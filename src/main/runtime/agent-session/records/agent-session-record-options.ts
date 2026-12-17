import {
  readCodexEffortChoices,
  recordCodexEffortChoices,
  validateCodexEffortChoices
} from '../../../../shared/agent-session/lifecycle/records/agent-session-codex-efforts'
import { agentSessionRefusalError } from '../../../../shared/agent-session/failures/agent-session-wire-refusals'
import type { AgentSessionOptionsReplacement } from '../../../../shared/agent-session/options/protocol/agent-session-options-replacement'
import type { AgentSessionRecord } from '../../../../shared/agent-session/lifecycle/agent-session-record'
import type { AgentSessionModelOption } from '../../../../shared/agent-session/options/model-catalog/agent-session-model-option'

export function replaceAgentSessionRecordOptions(
  record: AgentSessionRecord,
  replacement: AgentSessionOptionsReplacement
): AgentSessionRecord {
  const { lease } = record
  // At rest the host is the only writer: a pick is intent the next start replays.
  const atRest = lease.claimStatus === 'released' && lease.ownerProcess === null
  if (lease.runtimeFence !== replacement.fence || (lease.claimStatus !== 'live' && !atRest)) {
    throw agentSessionRefusalError('agent_session_ownership_unknown', { reason: 'leaseMoved' })
  }
  const current = validateCodexEffortChoices(record)
  return 'options' in replacement
    ? validateCodexEffortChoices({
        ...current,
        options: { ...replacement.options },
        updatedAt: replacement.now
      })
    : {
        ...current,
        // A permission written after staging supersedes a literal pick saved on the old target.
        ...(current.pendingProviderSwitch?.permissionMode
          ? {
              pendingProviderSwitch: { ...current.pendingProviderSwitch, permissionMode: undefined }
            }
          : {}),
        permissionMode: replacement.permissionMode,
        permissionPickId:
          replacement.permissionPickId === undefined
            ? current.permissionPickId
            : (replacement.permissionPickId ?? undefined),
        updatedAt: replacement.now
      }
}

/** Saved catalog only; missing model evidence permits options without starting discovery. */
export type AgentSessionAdmissionModels = readonly AgentSessionModelOption[] | undefined

export type AgentSessionOptionPick = {
  sessionId: string
  fence: number
  key: string
  value: string
  models: AgentSessionAdmissionModels
  now: number
}

export function pickAgentSessionOption(
  record: AgentSessionRecord,
  { key, value, models: _models, ...at }: AgentSessionOptionPick
): AgentSessionRecord {
  const current = validateCodexEffortChoices(record)
  const saved = readCodexEffortChoices(current)
  if (record.provider === 'codex' && key === 'effort') {
    const picked = replaceAgentSessionRecordOptions(current, {
      ...at,
      options: current.options ?? {}
    })
    return recordCodexEffortChoices(
      {
        ...picked,
        options: { ...current.options, effort: value }
      },
      saved?.remembered
    )
  }
  if (record.provider !== 'codex' || key !== 'model' || current.options?.model === value) {
    return replaceAgentSessionRecordOptions(current, {
      ...at,
      options: { ...current.options, [key]: value }
    })
  }
  const { model, effort, ...other } = current.options ?? {}
  const remembered = new Map(Object.entries(saved?.remembered ?? {}))
  const nextEffort = remembered.get(value)
  remembered.delete(value)
  if (model && effort) {
    remembered.set(model, effort)
  }
  const picked = replaceAgentSessionRecordOptions(current, {
    ...at,
    options: { ...other, model: value }
  })
  return recordCodexEffortChoices(
    {
      ...picked,
      options: { ...picked.options, ...(nextEffort ? { effort: nextEffort } : {}) }
    },
    Object.fromEntries([...remembered].slice(-32))
  )
}

/** Fill only missing options for the still-current model; explicit picks always win. */
export type AgentSessionRanOptions = {
  sessionId: string
  fence: number
  model: string
  options: Readonly<Record<string, string>>
  models: AgentSessionAdmissionModels
  now: number
}

export function recordAgentSessionRanOptions(
  record: AgentSessionRecord,
  { model, options, models: _models, ...at }: AgentSessionRanOptions
): AgentSessionRecord {
  const current = validateCodexEffortChoices(record)
  const saved = current.options ?? {}
  // These run options cannot follow a concurrent model change.
  if (saved.model !== undefined && saved.model !== model) {
    return current
  }
  const added = Object.entries({ ...options, model }).filter(
    ([key]) => key !== 'interactionMode' && saved[key] === undefined
  )
  if (added.length === 0) {
    return current
  }
  const optionsWithRun = { ...Object.fromEntries(added), ...saved }
  const updated = replaceAgentSessionRecordOptions(current, { ...at, options: optionsWithRun })
  return current.provider === 'codex'
    ? recordCodexEffortChoices(
        { ...updated, options: optionsWithRun },
        readCodexEffortChoices(current)?.remembered
      )
    : updated
}
