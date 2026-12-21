import {
  isProviderAuthenticated,
  providerRemainingHeadroomPercent,
  isProviderRateLimited
} from '../../shared/bots/provider-health'
import type { RateLimitState } from '../../shared/agent-usage/rate-limits/rate-limit-types'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rmdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  type ListeningModelPicker,
  parseListeningDecision,
  type ListeningContext,
  type ListeningDecision
} from '../../shared/speech/listening'
import type { Bot } from '../../shared/bot-types'
import { botStartOptions } from '../bots/bot-start-options'
import { classifyAgentModels } from '../../shared/agent-session/options/model-catalog/legacy-agent-models'
import { claudeVersionedModel } from '../../shared/agent-session/options/model-catalog/claude-model-lineup'
import type { Store } from '../persistence/loading-store/store'
import type { ListeningBotContext } from './listening/bot-context'
import { listeningPrompt } from './listening/evaluation'
import { runGenerationRequest } from '../text-generation/agent-generation-request'
import { spawnSourceControlAgent } from '../text-generation/execution/source-control-agent-launch'
import { cancelLocalGeneration } from '../text-generation/execution/source-control-generation-lanes'
import {
  prepareLocalCommitMessageAgentEnv,
  type CommitMessageAgentEnvironmentResolvers
} from '../text-generation/execution/commit-message-agent-environment'

import type { listeningTrace } from './listening/trace'
import { fallbackListeningModel, listeningCatalog } from './listening-catalog'

export function listeningModels(store: Store) {
  return listeningCatalog(store.getSettings())
}

export function listeningModelPicker(
  store: { getSettings(): Parameters<typeof listeningCatalog>[0] },
  bot: Pick<Bot, 'agent' | 'launch'>,
  limits?: RateLimitState | null
): ListeningModelPicker {
  const settings = store.getSettings()
  const catalog = listeningCatalog(settings)
  // Use the Bot's launch or the owner's explicit agent default, ignoring unrelated chat picks.
  const { model, effort } = botStartOptions(() => settings, bot, true)
  const requested =
    bot.agent === 'antigravity' && model === 'gemini-4-neon'
      ? `gemini-4-neon-${effort || 'low'}`
      : model
  const candidates = [...catalog].filter(([, params]) => params.agentId === bot.agent)
  const { legacy, hidden } = classifyAgentModels(
    bot.agent,
    candidates.map(([, params]) => ({ id: params.model }))
  )
  // Older cleanup defaults and pre-Neon Gemini models remain manual choices only. A Bot pinned to an
  // older Claude version keeps it: a newer release must not move its transcripts to another provider.
  const inherited = candidates.find(
    ([, params]) =>
      params.model === requested &&
      (!legacy.has(requested) || claudeVersionedModel(requested) !== null) &&
      !hidden.has(requested) &&
      !/(?:^|-)haiku(?:-|$)|^gemini-[123]\b|^gpt-5\.[0-4](?:-|$)/i.test(requested)
  )
  // Only preselect a fast alternative before consent. A live lease never changes provider.
  const fast = [...catalog].find(
    ([, entry]) =>
      entry.agentId === 'codex' &&
      entry.model === 'gpt-5.6-luna' &&
      isProviderAuthenticated('codex', limits) &&
      (providerRemainingHeadroomPercent('codex', limits) ?? 0) > 0
  )
  const fallback =
    catalog.has(fallbackListeningModel) && !isProviderRateLimited('antigravity', limits)
      ? fallbackListeningModel
      : null
  return {
    models: [...catalog.keys()],
    selected: inherited?.[0] ?? fast?.[0] ?? fallback
  }
}

type Environment = ReturnType<typeof prepareLocalCommitMessageAgentEnv>
const environments = new WeakMap<ListeningBotContext, { agent: string; ready: Environment }>()

export function prepareListeningEnvironment(
  host: ListeningBotContext,
  agent: string,
  resolvers?: CommitMessageAgentEnvironmentResolvers
): Environment {
  const current = environments.get(host)
  if (current?.agent === agent) {
    return current.ready
  }
  const ready = prepareLocalCommitMessageAgentEnv(agent, resolvers)
  environments.set(host, { agent, ready })
  const reset = (): void => {
    if (environments.get(host)?.ready === ready) {
      environments.delete(host)
    }
  }
  void ready.then((result) => {
    if (!result.ok) {
      reset()
    }
  }, reset)
  return ready
}

export async function generateListeningTip(
  store: Store,
  resolvers: CommitMessageAgentEnvironmentResolvers | undefined,
  model: string,
  host: ListeningBotContext,
  context: ListeningContext,
  signal: AbortSignal,
  trace?: ReturnType<typeof listeningTrace>,
  heard?: number
): Promise<ListeningDecision> {
  const params = listeningModels(store).get(model)
  if (!params || signal.aborted) {
    throw new Error('Listening model unavailable')
  }
  const ready = await prepareListeningEnvironment(host, params.agentId, resolvers)
  if (!ready.ok || signal.aborted) {
    throw new Error('Listening model unavailable')
  }
  const cwd = await mkdtemp(join(tmpdir(), 'knotport-listening-'))
  const laneId = randomUUID()
  const cancel = (): void => cancelLocalGeneration('dictation-cleanup', cwd, laneId)
  signal.addEventListener('abort', cancel, { once: true })
  try {
    signal.throwIfAborted()
    const prompt = listeningPrompt(host, context)
    trace?.('dispatch', {
      mode: 'cold',
      ...(heard !== undefined && !context.provisional
        ? { finalToDispatchMs: Math.round(performance.now() - heard) }
        : {}),
      bytes: Buffer.byteLength(prompt),
      queueMs: context.queueMs ?? 0
    })
    const result = await runGenerationRequest({
      params,
      target: { kind: 'local', cwd, laneId, env: ready.env },
      // Reuse the same no-tools execution policy as voice cleanup, with a distinct cancel lane.
      operation: 'dictation-cleanup',
      spawnAgent(input) {
        signal.throwIfAborted()
        const child = spawnSourceControlAgent(input)
        const ready = (): void => trace?.('runner-ready')
        if (child.ready) {
          void child.ready.then(ready, () => undefined)
        } else {
          child.once('spawn', ready)
        }
        child.stdout?.once('data', () => trace?.('first-output'))
        return child
      },
      shouldExecute: () => !signal.aborted,
      prompt
    })
    signal.throwIfAborted()
    if (!result.success) {
      if (result.canceled) {
        return { action: 'canceled' }
      }
      if (result.errorCode === 'timedOut') {
        return { action: 'timeout' }
      }
      throw new Error('Listening suggestion unavailable')
    }
    const decision = parseListeningDecision(result.rawOutput)
    if (!decision) {
      throw new Error('Invalid listening suggestion')
    }
    return decision
  } finally {
    signal.removeEventListener('abort', cancel)
    await rmdir(cwd).catch(() => undefined)
  }
}
