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

import { fallbackListeningModel, listeningCatalog } from './listening-catalog'

export function listeningModels(store: Store) {
  return listeningCatalog(store.getSettings())
}

export function listeningModelPicker(
  store: { getSettings(): Parameters<typeof listeningCatalog>[0] },
  bot: Pick<Bot, 'agent' | 'launch'>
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
  // Older cleanup defaults and pre-Neon Gemini models remain manual choices only.
  const inherited = candidates.find(
    ([, params]) =>
      params.model === requested &&
      !legacy.has(requested) &&
      !hidden.has(requested) &&
      !/(?:^|-)haiku(?:-|$)|^gemini-[123]\b|^gpt-5\.[0-4](?:-|$)/i.test(requested)
  )
  return {
    models: [...catalog.keys()],
    selected:
      inherited?.[0] ?? (catalog.has(fallbackListeningModel) ? fallbackListeningModel : null)
  }
}

export async function generateListeningTip(
  store: Store,
  resolvers: CommitMessageAgentEnvironmentResolvers | undefined,
  model: string,
  host: ListeningBotContext,
  context: ListeningContext,
  signal: AbortSignal
): Promise<ListeningDecision> {
  const params = listeningModels(store).get(model)
  if (!params || signal.aborted) {
    throw new Error('Listening model unavailable')
  }
  const ready = await prepareLocalCommitMessageAgentEnv(params.agentId, resolvers)
  if (!ready.ok || signal.aborted) {
    throw new Error('Listening model unavailable')
  }
  const cwd = await mkdtemp(join(tmpdir(), 'knotport-listening-'))
  const laneId = randomUUID()
  const cancel = (): void => cancelLocalGeneration('dictation-cleanup', cwd, laneId)
  signal.addEventListener('abort', cancel, { once: true })
  try {
    signal.throwIfAborted()
    const result = await runGenerationRequest({
      params,
      target: { kind: 'local', cwd, laneId, env: ready.env },
      // Reuse the same no-tools execution policy as voice cleanup, with a distinct cancel lane.
      operation: 'dictation-cleanup',
      spawnAgent: spawnSourceControlAgent,
      shouldExecute: () => !signal.aborted,
      prompt: listeningPrompt(host, context)
    })
    signal.throwIfAborted()
    if (!result.success) {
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
