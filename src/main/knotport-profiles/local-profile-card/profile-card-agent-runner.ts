import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { isTuiAgentEnabled } from '../../../shared/agent-launch/catalog/tui-agent-selection'
import type { RateLimitState } from '../../../shared/agent-usage/rate-limits/rate-limit-types'
import { isBotAgent, type BotAgent } from '../../../shared/bot-types'
import {
  botProviderDisplayName,
  isProviderAuthenticated,
  isProviderRateLimited,
  selectHealthyFallbackProvider
} from '../../../shared/bots/provider-failover'
import {
  isNamingOnlyTextAgent,
  listCommitMessageAgentIds
} from '../../../shared/source-control/ai/generation/commit-message-agent-spec'
import type { ResolvedSourceControlAiGenerationParams } from '../../../shared/source-control/ai/source-control-ai-operation-resolution'
import { runGenerationRequest } from '../../text-generation/agent-generation-request'
import { resolveCommitMessageSettings } from '../../text-generation/commit-message-text-generation'
import {
  prepareLocalCommitMessageAgentEnv,
  type CommitMessageAgentEnvironmentResolvers
} from '../../text-generation/execution/commit-message-agent-environment'
import { spawnSourceControlAgent } from '../../text-generation/execution/source-control-agent-launch'
import { cancelLocalGeneration } from '../../text-generation/execution/source-control-generation-lanes'

const AGENT_PROFILE_CARD_TIMEOUT_MS = 75_000
const PROFILE_CARD_AGENT_FOLDER = (): string => join(tmpdir(), 'knotport-profile-card-builder')

const DEFAULT_FALLBACK_PROVIDER_ORDER: readonly BotAgent[] = [
  'antigravity',
  'claude',
  'codex',
  'gemini',
  'opencode',
  'opencode2',
  'cursor',
  'copilot',
  'kimi',
  'grok'
]

export type ProfileCardAgentRunnerResult =
  | { ok: true; rawOutput: string; agentLabel?: string }
  | { ok: false; reason: string }

export type ProfileCardAgentRunner = (prompt: string) => Promise<ProfileCardAgentRunnerResult>

export type ProfileCardAgentParamsRunner = (
  params: ResolvedSourceControlAiGenerationParams,
  prompt: string
) => Promise<ProfileCardAgentRunnerResult>

export type ProfileCardRunnerDeps = {
  getSettings?: () => Parameters<typeof resolveCommitMessageSettings>[0]
  getAgentEnvResolvers?: () => CommitMessageAgentEnvironmentResolvers | undefined
  getRateLimits?: () =>
    | Promise<RateLimitState | null | undefined>
    | RateLimitState
    | null
    | undefined
  runAgentForParams?: ProfileCardAgentParamsRunner
}

function resolveParamsForSpecificAgent(
  settings: Parameters<typeof resolveCommitMessageSettings>[0],
  agentId: BotAgent
): ResolvedSourceControlAiGenerationParams | null {
  const resolved = resolveCommitMessageSettings(
    {
      ...settings,
      defaultTuiAgent: agentId,
      sourceControlAi: settings.sourceControlAi
        ? {
            ...settings.sourceControlAi,
            agentId,
            actions: undefined,
            launchActionDefaults: undefined
          }
        : undefined,
      commitMessageAi: undefined
    },
    undefined,
    'commitMessage'
  )
  return resolved.ok ? resolved.params : null
}

/**
 * Builds an ordered list of local text-generation candidates for profile synthesis.
 * When the configured primary provider is rate-limited (e.g., Claude at 100%), healthy
 * authenticated fallback providers (such as Antigravity) are promoted to run first.
 */
export function resolveProfileCardAgentCandidates(
  settings: Parameters<typeof resolveCommitMessageSettings>[0],
  rateLimits: RateLimitState | null | undefined,
  now = Date.now()
): ResolvedSourceControlAiGenerationParams[] {
  const candidates: ResolvedSourceControlAiGenerationParams[] = []
  const seenAgentIds = new Set<string>()
  const pushParams = (params: ResolvedSourceControlAiGenerationParams | null): void => {
    if (!params || seenAgentIds.has(params.agentId)) {
      return
    }
    seenAgentIds.add(params.agentId)
    candidates.push(params)
  }

  const readyAgents: BotAgent[] = listCommitMessageAgentIds().filter(
    (id): id is BotAgent =>
      isBotAgent(id) &&
      !isNamingOnlyTextAgent(id) &&
      isTuiAgentEnabled(id, settings.disabledTuiAgents)
  )

  const primaryResolved = resolveCommitMessageSettings(settings, undefined, 'commitMessage')
  const primaryAgentId = primaryResolved.ok ? primaryResolved.params.agentId : null
  const primaryIsRateLimited =
    primaryAgentId !== null &&
    isBotAgent(primaryAgentId) &&
    isProviderRateLimited(primaryAgentId, rateLimits, now)

  if (primaryResolved.ok && !primaryIsRateLimited) {
    pushParams(primaryResolved.params)
  }

  const excludedForSelector = new Set<BotAgent>(
    [...seenAgentIds].filter((id): id is BotAgent => isBotAgent(id))
  )
  if (primaryIsRateLimited && primaryAgentId && isBotAgent(primaryAgentId)) {
    const preflight = selectHealthyFallbackProvider({
      currentAgent: primaryAgentId,
      readyAgents,
      rateLimits,
      excludeAgents: excludedForSelector,
      now
    })
    if (preflight) {
      excludedForSelector.add(preflight.agent)
      pushParams(resolveParamsForSpecificAgent(settings, preflight.agent))
    }
  }

  const seedAgent: BotAgent =
    primaryAgentId && isBotAgent(primaryAgentId) ? primaryAgentId : (readyAgents[0] ?? 'claude')
  for (let i = 0; i < readyAgents.length; i += 1) {
    const nextHealthy = selectHealthyFallbackProvider({
      currentAgent: seedAgent,
      readyAgents,
      rateLimits,
      excludeAgents: excludedForSelector,
      forceSwitch: true,
      now
    })
    if (!nextHealthy) {
      break
    }
    excludedForSelector.add(nextHealthy.agent)
    pushParams(resolveParamsForSpecificAgent(settings, nextHealthy.agent))
  }

  const readySet = new Set<BotAgent>(readyAgents)
  for (const agentId of DEFAULT_FALLBACK_PROVIDER_ORDER) {
    if (!readySet.has(agentId) || seenAgentIds.has(agentId)) {
      continue
    }
    if (isProviderRateLimited(agentId, rateLimits, now)) {
      continue
    }
    if (rateLimits && !isProviderAuthenticated(agentId, rateLimits)) {
      continue
    }
    pushParams(resolveParamsForSpecificAgent(settings, agentId))
  }

  if (candidates.length === 0 && !rateLimits) {
    for (const agentId of DEFAULT_FALLBACK_PROVIDER_ORDER) {
      if (readySet.has(agentId)) {
        pushParams(resolveParamsForSpecificAgent(settings, agentId))
      }
    }
  }

  return candidates
}

export async function runProfileCardGenerationForParams(
  params: ResolvedSourceControlAiGenerationParams,
  prompt: string,
  getAgentEnvResolvers?: ProfileCardRunnerDeps['getAgentEnvResolvers']
): Promise<ProfileCardAgentRunnerResult> {
  const cwd = PROFILE_CARD_AGENT_FOLDER()
  const laneId = randomUUID()
  const stop = Promise.withResolvers<'timed-out'>()
  const timer = setTimeout(() => stop.resolve('timed-out'), AGENT_PROFILE_CARD_TIMEOUT_MS)
  let timedOut = false
  try {
    const prepared = await Promise.race([
      prepareLocalCommitMessageAgentEnv(params.agentId, getAgentEnvResolvers?.()),
      stop.promise
    ])
    if (prepared === 'timed-out') {
      timedOut = true
      return { ok: false, reason: 'Timed out preparing local agent environment.' }
    }
    if (!prepared.ok) {
      return { ok: false, reason: prepared.error }
    }
    await mkdir(cwd, { recursive: true })
    const generation = runGenerationRequest({
      params,
      prompt,
      target: { kind: 'local', cwd, laneId, ...(prepared.env ? { env: prepared.env } : {}) },
      operation: 'dictation-cleanup',
      spawnAgent: spawnSourceControlAgent
    })
    const outcome = await Promise.race([generation, stop.promise])
    if (outcome === 'timed-out') {
      timedOut = true
      return { ok: false, reason: 'Local agent synthesis timed out.' }
    }
    if (!outcome.success) {
      return { ok: false, reason: outcome.error }
    }
    return {
      ok: true,
      rawOutput: outcome.rawOutput,
      agentLabel: outcome.agentLabel ?? botProviderDisplayName(params.agentId)
    }
  } catch (error) {
    return {
      ok: false,
      reason: error instanceof Error ? error.message : String(error)
    }
  } finally {
    clearTimeout(timer)
    if (timedOut) {
      cancelLocalGeneration('dictation-cleanup', cwd, laneId)
    }
  }
}

export function createLocalAgentProfileCardRunner(
  deps: ProfileCardRunnerDeps
): ProfileCardAgentRunner {
  return async (prompt: string): Promise<ProfileCardAgentRunnerResult> => {
    if (!deps.getSettings) {
      return { ok: false, reason: 'No local agent settings available.' }
    }
    const settings = deps.getSettings()
    let rateLimits: RateLimitState | null | undefined = null
    try {
      rateLimits = await deps.getRateLimits?.()
    } catch {
      rateLimits = null
    }
    const candidates = resolveProfileCardAgentCandidates(settings, rateLimits)
    if (candidates.length === 0) {
      return { ok: false, reason: 'No healthy signed-in AI providers are currently available.' }
    }
    const executor: ProfileCardAgentParamsRunner =
      deps.runAgentForParams ??
      ((params, text) => runProfileCardGenerationForParams(params, text, deps.getAgentEnvResolvers))

    const failures: string[] = []
    for (const candidate of candidates) {
      const label = botProviderDisplayName(candidate.agentId)
      const outcome = await executor(candidate, prompt)
      if (outcome.ok) {
        return { ok: true, rawOutput: outcome.rawOutput, agentLabel: outcome.agentLabel ?? label }
      }
      failures.push(`${label}: ${outcome.reason}`)
    }
    return { ok: false, reason: failures.join(' · ') }
  }
}
