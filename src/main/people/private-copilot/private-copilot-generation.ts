// One bounded, tool-free call to the signed-in local model, shared by the private copilot's judges.
import { randomUUID } from 'node:crypto'
import { mkdtemp, rmdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Bot } from '../../../shared/bot-types'
import type { KnotportRuntimeService } from '../../runtime/knotport-runtime'
import type { listeningCatalog } from '../../speech/listening-catalog'
import { runGenerationRequest } from '../../text-generation/agent-generation-request'
import {
  prepareLocalCommitMessageAgentEnv,
  type CommitMessageAgentEnvironmentResolvers
} from '../../text-generation/execution/commit-message-agent-environment'
import { spawnSourceControlAgent } from '../../text-generation/execution/source-control-agent-launch'
import { cancelLocalGeneration } from '../../text-generation/execution/source-control-generation-lanes'
import { resolvePrivateCopilotEvaluationModel } from './private-copilot-superagent'

export type PrivateCopilotGenerationDeps = {
  getRuntime?: () => KnotportRuntimeService | null
  getSettings: () => Parameters<typeof listeningCatalog>[0] | null
  listLocalBots?: () => readonly Bot[]
  resolvers?: CommitMessageAgentEnvironmentResolvers
}

/** The model's raw answer, or null when no signed-in model is available or the call failed.
 *  Throws only when `signal` is aborted. */
export async function runPrivateCopilotGeneration({
  prompt,
  signal,
  preferredBotId,
  deps
}: {
  prompt: string
  signal: AbortSignal
  preferredBotId?: string | null
  deps: PrivateCopilotGenerationDeps
}): Promise<string | null> {
  signal.throwIfAborted()
  const params = await resolvePrivateCopilotEvaluationModel({
    runtime: deps.getRuntime?.() ?? null,
    settings: deps.getSettings(),
    bots: deps.listLocalBots?.() ?? [],
    preferredBotId
  })
  if (!params) {
    return null
  }
  const ready = await prepareLocalCommitMessageAgentEnv(params.agentId, deps.resolvers).catch(
    () => ({ ok: false as const })
  )
  if (!ready.ok || signal.aborted) {
    return null
  }
  const cwd = await mkdtemp(join(tmpdir(), 'knotport-private-copilot-'))
  const laneId = randomUUID()
  const cancel = (): void => cancelLocalGeneration('dictation-cleanup', cwd, laneId)
  signal.addEventListener('abort', cancel, { once: true })
  try {
    signal.throwIfAborted()
    const result = await runGenerationRequest({
      params,
      target: { kind: 'local', cwd, laneId, env: ready.env },
      operation: 'dictation-cleanup',
      spawnAgent: spawnSourceControlAgent,
      shouldExecute: () => !signal.aborted,
      prompt
    })
    signal.throwIfAborted()
    return result.success ? result.rawOutput : null
  } finally {
    signal.removeEventListener('abort', cancel)
    await rmdir(cwd).catch(() => undefined)
  }
}
