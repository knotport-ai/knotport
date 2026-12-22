// One bounded, tool-free call to the model a local bot is set up with, shared by the private
// copilot's judges and shared doc suggestions. Callers never name an agent or a model.
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Bot } from '../../shared/bot-types'
import { resolvePrivateCopilotEvaluationModel } from '../people/private-copilot/private-copilot-superagent'
import type { KnotportRuntimeService } from '../runtime/knotport-runtime'
import type { listeningCatalog } from '../speech/listening-catalog'
import { runGenerationRequest } from './agent-generation-request'
import {
  prepareLocalCommitMessageAgentEnv,
  type CommitMessageAgentEnvironmentResolvers
} from './execution/commit-message-agent-environment'
import { spawnSourceControlAgent } from './execution/source-control-agent-launch'
import { cancelLocalGeneration } from './execution/source-control-generation-lanes'
import type { TextGenerationOperation } from './source-control-text-generation-types'

export type LocalBotGenerationDeps = {
  getRuntime?: () => KnotportRuntimeService | null
  getSettings: () => Parameters<typeof listeningCatalog>[0] | null
  listLocalBots?: () => readonly Bot[]
  resolvers?: CommitMessageAgentEnvironmentResolvers
}

export type LocalBotGenerationResult =
  | { status: 'ok'; text: string }
  | { status: 'unconfigured' }
  | { status: 'failed' }

/** Throws only when `signal` is aborted. */
export async function runLocalBotGeneration({
  operation,
  prompt,
  signal,
  preferredBotId,
  deps
}: {
  operation: TextGenerationOperation
  prompt: string
  signal: AbortSignal
  preferredBotId?: string | null
  deps: LocalBotGenerationDeps
}): Promise<LocalBotGenerationResult> {
  signal.throwIfAborted()
  const params = await resolvePrivateCopilotEvaluationModel({
    runtime: deps.getRuntime?.() ?? null,
    settings: deps.getSettings(),
    bots: deps.listLocalBots?.() ?? [],
    preferredBotId
  })
  if (!params) {
    return { status: 'unconfigured' }
  }
  const ready = await prepareLocalCommitMessageAgentEnv(params.agentId, deps.resolvers).catch(
    () => ({ ok: false as const })
  )
  signal.throwIfAborted()
  if (!ready.ok) {
    return { status: 'failed' }
  }
  const cwd = await mkdtemp(join(tmpdir(), 'knotport-generation-'))
  const laneId = randomUUID()
  const cancel = (): void => cancelLocalGeneration(operation, cwd, laneId)
  signal.addEventListener('abort', cancel, { once: true })
  try {
    signal.throwIfAborted()
    const result = await runGenerationRequest({
      params,
      target: { kind: 'local', cwd, laneId, env: ready.env },
      operation,
      spawnAgent: spawnSourceControlAgent,
      shouldExecute: () => !signal.aborted,
      prompt
    })
    signal.throwIfAborted()
    return result.success ? { status: 'ok', text: result.rawOutput } : { status: 'failed' }
  } finally {
    signal.removeEventListener('abort', cancel)
    await rm(cwd, { recursive: true, force: true }).catch(() => undefined)
  }
}
