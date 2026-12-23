// The local text-generation fallback for a shared Bot turn when no Knotport runtime adapter is
// available: the owner's commit-message agent answers the prompt in a scratch directory.
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runGenerationRequest } from '../../text-generation/agent-generation-request'
import type { NewChatPermissionSettings } from '../../../shared/agent-launch/permissions/agent-chat-permission-mode'
import { resolveCommitMessageSettings } from '../../text-generation/commit-message-text-generation'
import { prepareLocalCommitMessageAgentEnv } from '../../text-generation/execution/commit-message-agent-environment'
import { spawnSourceControlAgent } from '../../text-generation/execution/source-control-agent-launch'
import { assertConfinedBotAgentSupported } from './non-owner-confinement-enforcement'
import type { ExecuteBotTurnInput } from './shared-group-bot-runner-types'

/** What a shared conversation's turns read of the owner's settings. */
export type SharedBotRunnerSettings = Parameters<typeof resolveCommitMessageSettings>[0] &
  Partial<NewChatPermissionSettings>

export async function executeFallbackBotTurn(
  input: ExecuteBotTurnInput,
  getSettings: () => Parameters<typeof resolveCommitMessageSettings>[0]
): Promise<{ replyText: string }> {
  assertConfinedBotAgentSupported('fallback', input.policy)
  input.callbacks.onStepEvent({ kind: 'phase', phase: 'working' })
  const resolved = resolveCommitMessageSettings(getSettings(), undefined, 'commitMessage')
  if (!resolved.ok) {
    throw new Error(resolved.error)
  }
  const prepared = await prepareLocalCommitMessageAgentEnv(resolved.params.agentId, undefined)
  if (!prepared.ok) {
    throw new Error(prepared.error)
  }
  // A turn held to its conversation never shares a folder with another conversation's.
  const cwd = input.policy.confined
    ? input.policy.cwd
    : (input.memoryScope?.scopeDir ?? join(tmpdir(), 'knotport-shared-bot-turns'))
  await mkdir(cwd, { recursive: true })
  const outcome = await runGenerationRequest({
    params: resolved.params,
    prompt: input.prompt,
    target: {
      kind: 'local',
      cwd,
      laneId: randomUUID(),
      ...(prepared.env ? { env: prepared.env } : {})
    },
    operation: 'dictation-cleanup',
    spawnAgent: spawnSourceControlAgent
  })
  if (!outcome.success) {
    throw new Error(outcome.error)
  }
  return { replyText: outcome.rawOutput.trim() }
}
