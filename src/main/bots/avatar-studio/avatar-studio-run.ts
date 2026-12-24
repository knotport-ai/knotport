// Draws a bot's picture with an agent this computer is signed in to. Each run has a temporary folder of
// its own, which goes away with it, as does what the run left in the agent's home.
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { avatarDrawingInReply } from '../../../shared/avatars/drawing/avatar-drawing-sanitizer'
import {
  BOT_AVATAR_PAINTERS,
  type BotAvatarDrawParams
} from '../../../shared/rpc-contract/bot-avatar-params'
import {
  runClaudeGenerationAttempts,
  type ClaudeGenerationAttempt
} from '../../../shared/text-generation/launch/claude-background-run-isolation'
import type { AvatarStudioResult } from '../../../shared/bots/avatar-studio-result'
import { mergeCommandEnvironment } from '../../../shared/shell/launch/command-environment'
import {
  prepareLocalCommitMessageAgentEnv,
  type CommitMessageAgentEnvironmentResolvers
} from '../../text-generation/execution/commit-message-agent-environment'
import { managedGenerationBinary } from '../../text-generation/execution/managed-generation-binary'
import { spawnSourceControlAgent } from '../../text-generation/execution/source-control-agent-launch'
import {
  cancelLocalGeneration,
  runCancelableLocalGeneration
} from '../../text-generation/execution/source-control-generation-lanes'
import { runLocalPlanForAgent } from '../../text-generation/execution/source-control-local-generation'
import type {
  InternalTextGenerationResult,
  SpawnSourceControlAgent
} from '../../text-generation/source-control-text-generation-types'
import { avatarDrawerLabel, planAvatarRun, type AvatarReference } from './avatar-run-plan'
import {
  avatarImageType,
  avatarRunAnswer,
  avatarRunIds,
  readAvatarRunImage,
  removeAvatarRunLeftovers
} from './avatar-run-output'

export type AvatarStudioDeps = {
  resolvers: CommitMessageAgentEnvironmentResolvers | undefined
  /** The user's own command for the agent, from Agent settings. */
  command: string | undefined
  spawnAgent?: SpawnSourceControlAgent
}

const OPERATION = 'bot-avatar'
const RUN_TIMEOUT_MS = 240_000
const MAX_RUNS = 3
const runs = new Map<string, AbortController>()

export function cancelAvatarRun(requestId: string): boolean {
  const run = runs.get(requestId)
  run?.abort()
  return run !== undefined
}

/** Runs the request; canceled by `cancelAvatarRun`, or when `signal` says its window is gone. */
export async function runAvatarStudio(
  params: BotAvatarDrawParams,
  deps: AvatarStudioDeps,
  signal?: AbortSignal
): Promise<AvatarStudioResult> {
  if (params.kind === 'picture' && !BOT_AVATAR_PAINTERS.includes(params.agent)) {
    return { ok: false, reason: 'no-image-tool' }
  }
  if (runs.size >= MAX_RUNS || runs.has(params.requestId)) {
    return { ok: false, reason: 'busy' }
  }
  const own = new AbortController()
  runs.set(params.requestId, own)
  try {
    return await drawInFolder(
      params,
      deps,
      signal ? AbortSignal.any([own.signal, signal]) : own.signal
    )
  } finally {
    runs.delete(params.requestId)
  }
}

async function stageReference(
  cwd: string,
  base64: string
): Promise<AvatarReference | 'bad-reference'> {
  const bytes = Buffer.from(base64, 'base64')
  const mediaType = avatarImageType(bytes)
  if (mediaType !== 'image/png' && mediaType !== 'image/jpeg') {
    return 'bad-reference'
  }
  const path = join(cwd, mediaType === 'image/png' ? 'character.png' : 'character.jpg')
  await writeFile(path, bytes, { mode: 0o600 })
  return { path, mediaType, base64 }
}

async function drawInFolder(
  params: BotAvatarDrawParams,
  deps: AvatarStudioDeps,
  signal: AbortSignal
): Promise<AvatarStudioResult> {
  const { agent, kind, requestId } = params
  const ready = await prepareLocalCommitMessageAgentEnv(agent, deps.resolvers)
  if (!ready.ok) {
    return { ok: false, reason: 'failed', detail: ready.error }
  }
  if (signal.aborted) {
    return { ok: false, reason: 'canceled' }
  }
  const cwd = await mkdtemp(join(tmpdir(), 'knotport-avatar-'))
  const target = { kind: 'local' as const, cwd, laneId: requestId, env: ready.env }
  const cancel = (): void => cancelLocalGeneration(OPERATION, cwd, requestId)
  signal.addEventListener('abort', cancel, { once: true })
  let everyOutput = ''
  let output = ''
  let env: NodeJS.ProcessEnv = ready.env ?? process.env
  try {
    const reference = params.reference ? await stageReference(cwd, params.reference) : null
    if (reference === 'bad-reference') {
      return { ok: false, reason: 'bad-reference' }
    }
    const spawnAgent: SpawnSourceControlAgent = (input) => {
      const child = (deps.spawnAgent ?? spawnSourceControlAgent)(input)
      output = ''
      // The runner keeps output only of a run that ended well; one that didn't left folders too.
      child.stdout?.on('data', (chunk: Buffer) => {
        const text = chunk.toString('latin1')
        output += text
        everyOutput += text
      })
      return child
    }
    const run = async (
      attempt: ClaudeGenerationAttempt,
      ownDefaultModel = false
    ): Promise<InternalTextGenerationResult> => {
      const planned = planAvatarRun(
        { agent, kind, what: params.prompt, reference, command: deps.command, ownDefaultModel },
        attempt
      )
      if (!planned.ok) {
        return { success: false, error: planned.error }
      }
      const { plan } = planned
      env = mergeCommandEnvironment(ready.env, plan.env, process.platform) ?? process.env
      const managed = deps.command?.trim()
        ? null
        : await runCancelableLocalGeneration(
            OPERATION,
            cwd,
            () => managedGenerationBinary(agent, plan, target),
            requestId
          )
      if (managed !== null && typeof managed !== 'string') {
        return managed
      }
      return runLocalPlanForAgent({
        agentId: agent,
        plan: { ...plan, binary: managed ?? plan.binary },
        target,
        operation: OPERATION,
        spawnAgent,
        shouldExecute: () => !signal.aborted,
        timeoutMs: RUN_TIMEOUT_MS
      })
    }
    let result = await runClaudeGenerationAttempts({
      agentId: agent,
      canOmitEffort: true,
      run,
      failedExit: (outcome) => (outcome.success ? undefined : outcome.failureOutput)
    })
    // An account without the fast model draws with the one its CLI picks.
    if (
      agent === 'antigravity' &&
      kind === 'drawing' &&
      !result.success &&
      !signal.aborted &&
      /\bmodel\b/i.test(`${result.error} ${result.failureOutput?.stderr ?? ''}`)
    ) {
      result = await run({ strictMcp: true, legacyToolPolicy: false, omitEffort: false }, true)
    }
    if (signal.aborted) {
      return { ok: false, reason: 'canceled' }
    }
    const stdout = Buffer.from(output, 'latin1').toString('utf8')
    if (kind === 'picture') {
      // The picture is what counts: an agent may stumble after its image tool already saved it.
      const image = await readAvatarRunImage(agent, env, avatarRunIds(stdout))
      if (image) {
        return {
          ok: true,
          kind,
          mediaType: image.type,
          image: image.bytes.toString('base64')
        }
      }
    }
    if (!result.success) {
      return { ok: false, reason: 'failed', detail: result.error }
    }
    if (kind === 'picture') {
      return { ok: false, reason: 'no-image' }
    }
    const svg = avatarDrawingInReply(avatarRunAnswer(agent, stdout))
    return svg ? { ok: true, kind, svg } : { ok: false, reason: 'no-drawing' }
  } catch (error) {
    console.error(`[bot-avatar] ${avatarDrawerLabel(agent)} could not draw:`, error)
    return { ok: false, reason: signal.aborted ? 'canceled' : 'failed' }
  } finally {
    signal.removeEventListener('abort', cancel)
    await removeAvatarRunLeftovers(agent, env, avatarRunIds(everyOutput))
    await rm(cwd, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined)
  }
}
