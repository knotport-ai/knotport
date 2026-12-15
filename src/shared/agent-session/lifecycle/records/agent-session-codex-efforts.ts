import { createHash } from 'node:crypto'
import {
  keepCodexEffortRecovery,
  type CodexEffortRecoveryEntry
} from './agent-session-codex-effort-recovery'
import type {
  AgentSessionExecutionOptions,
  StoredAgentSessionExecutionOptions
} from '../../options/protocol/agent-session-execution-options'
import { readCodexSubmissionChoice } from '../../options/protocol/agent-session-execution-options'
import { agentSessionAccountFingerprint } from '../accounts/agent-session-account-fingerprint'
import {
  agentSessionAccountHomesEqual,
  isLegacyAgentSessionAccountHome
} from '../accounts/agent-session-account-home'
import { agentSessionScopeKey, type AgentSessionRecord } from '../agent-session-record'
import { isAgentSessionOptions } from '../provider-switch/agent-session-provider-switch'

export type CodexEffortChoices = {
  scope: string
  model: string
  effort?: string
  remembered: Record<string, string>
}

export type CodexEffortRecordFields = {
  codexEffortChoices?: CodexEffortChoices
  codexEffortRecovery?: readonly CodexEffortRecoveryEntry[]
  codexEffortAccountSequence?: number
}

export type CodexEffortForDispatch = {
  sealed?: true
  account: string
  model: string
  effort: string
}

type EffortRecord = Pick<
  AgentSessionRecord,
  | 'provider'
  | 'sessionId'
  | 'location'
  | 'accountHome'
  | 'launchedAccount'
  | 'providerContextBoundary'
  | 'providerSwitchedAtFence'
  | 'options'
  | 'codexEffortRecovery'
  | 'codexEffortAccountSequence'
> & { lease: Pick<AgentSessionRecord['lease'], 'runtimeFence'>; codexEffortChoices?: unknown }

function scopeFor(record: EffortRecord): { account: string; scope: string } | undefined {
  if (
    record.provider !== 'codex' ||
    !record.accountHome ||
    !isLegacyAgentSessionAccountHome(record.accountHome) ||
    record.accountHome.variable !== 'CODEX_HOME' ||
    !record.accountHome.path ||
    !record.location?.executionHostId ||
    !record.location.workspaceId
  ) {
    return undefined
  }
  const launch = record.launchedAccount
  if (
    launch?.fence === record.lease.runtimeFence &&
    !agentSessionAccountHomesEqual(record.accountHome, launch.accountHome)
  ) {
    return undefined
  }
  const account = agentSessionAccountFingerprint(
    'codex',
    record.accountHome,
    record.location.wslDistro
  )
  // The switch fence survives an older writer restoring the original boundary.
  const scope = createHash('sha256')
    .update(
      JSON.stringify([
        account,
        agentSessionScopeKey(record.location),
        record.sessionId,
        record.providerContextBoundary?.operationId,
        record.providerSwitchedAtFence,
        ...(record.codexEffortAccountSequence === undefined
          ? []
          : [record.codexEffortAccountSequence])
      ])
    )
    .digest('hex')
  return { account, scope }
}

export function readCodexEffortChoices(record: EffortRecord): CodexEffortChoices | undefined {
  const identity = scopeFor(record)
  const saved = record.codexEffortChoices
  if (
    !identity ||
    !saved ||
    typeof saved !== 'object' ||
    !('scope' in saved) ||
    saved.scope !== identity.scope ||
    !('model' in saved) ||
    typeof saved.model !== 'string' ||
    !saved.model ||
    saved.model !== record.options?.model ||
    !('remembered' in saved) ||
    !isAgentSessionOptions(saved.remembered)
  ) {
    return undefined
  }
  const effort = 'effort' in saved ? saved.effort : undefined
  if ((effort !== undefined && typeof effort !== 'string') || effort !== record.options?.effort) {
    return undefined
  }
  return {
    scope: identity.scope,
    model: saved.model,
    ...(effort ? { effort } : {}),
    remembered: saved.remembered
  }
}

export function withoutCodexEffort<T extends Record<string, unknown>>(
  options: T
): Omit<T, 'effort'> {
  const { effort: _effort, ...rest } = options
  return rest
}

/** Old writers can preserve the receipt bytes but cannot approve an edited choice or account. */
export function archiveCodexEffortChoices<T extends EffortRecord>(record: T): T {
  const archive = keepCodexEffortRecovery(
    record.codexEffortRecovery,
    record.options?.model,
    record.provider === 'codex' ? record.options?.effort : undefined,
    undefined,
    record.codexEffortChoices
  )
  return archive === record.codexEffortRecovery
    ? record
    : { ...record, codexEffortRecovery: archive }
}

export function validateCodexEffortChoices<T extends EffortRecord>(record: T, legacy?: unknown) {
  const { codexEffortChoices: _stored, ...rest } = record
  const saved = readCodexEffortChoices(record)
  const options =
    record.provider === 'codex' && !saved && record.options?.effort !== undefined
      ? withoutCodexEffort(record.options)
      : record.options
  const recovery = keepCodexEffortRecovery(
    record.codexEffortRecovery,
    record.provider === 'codex' ? record.options?.model : undefined,
    record.provider === 'codex' && !saved ? record.options?.effort : undefined,
    legacy,
    saved ? undefined : record.codexEffortChoices
  )
  return {
    ...rest,
    ...(recovery ? { codexEffortRecovery: recovery } : {}),
    ...(options ? { options } : {}),
    ...(saved ? { codexEffortChoices: saved } : {})
  }
}

/** Only a new explicit pick, launch choice or accepted run can mint a receipt. */
export function recordCodexEffortChoices(
  record: AgentSessionRecord,
  remembered: Record<string, string> = {}
): AgentSessionRecord {
  const identity = scopeFor(record)
  const { model, effort } = record.options ?? {}
  if (!identity || !model || (!effort && Object.keys(remembered).length === 0)) {
    return validateCodexEffortChoices(record)
  }
  return {
    ...record,
    codexEffortChoices: { scope: identity.scope, model, ...(effort ? { effort } : {}), remembered }
  }
}

export function codexEffortForDispatch(
  record: AgentSessionRecord,
  options: { model?: string; effort?: string } | undefined
): CodexEffortForDispatch | undefined {
  const saved = readCodexEffortChoices(record)
  const identity = scopeFor(record)
  return saved?.effort &&
    identity &&
    (options === undefined || (options.model === saved.model && options.effort === saved.effort))
    ? { account: identity.account, model: saved.model, effort: saved.effort }
    : undefined
}

/** A queued choice is separate from mutable chat defaults and inert in older readers. */
export function captureCodexSubmissionEffort(
  record: AgentSessionRecord | undefined,
  options: AgentSessionExecutionOptions | undefined
): StoredAgentSessionExecutionOptions | undefined {
  if (!record || record.provider !== 'codex' || !options?.effort) {
    return options
  }
  const authorized = codexEffortForDispatch(record, options)
  const identity = scopeFor(record)
  return {
    ...withoutCodexEffort(options),
    ...(authorized && identity
      ? { codexEffortChoice: JSON.stringify([identity.scope, authorized.model, authorized.effort]) }
      : {})
  }
}

export function codexSubmissionEffortForDispatch(
  record: AgentSessionRecord,
  options: AgentSessionExecutionOptions | undefined,
  allowCurrent = true
): CodexEffortForDispatch | undefined {
  const saved = readCodexSubmissionChoice(options)
  const current = scopeFor(record)
  if (saved) {
    return current?.scope === saved.scope
      ? { account: current.account, model: saved.model, effort: saved.effort, sealed: true }
      : undefined
  }
  return allowCurrent || options === undefined ? codexEffortForDispatch(record, options) : undefined
}
