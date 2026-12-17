import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import {
  parseListeningDecision,
  type ListeningContext,
  type ListeningDecision
} from '../../../shared/speech/listening'
import {
  claudeBackgroundArgs,
  claudeTextGenerationToolArgs
} from '../../../shared/text-generation/launch/claude-background-run-isolation'
import { spawnSourceControlAgent } from '../../text-generation/execution/source-control-agent-launch'
import { managedGenerationBinary } from '../../text-generation/execution/managed-generation-binary'
import { antigravityToolFreeSettings } from '../../text-generation/policies/source-control-antigravity-policy'
import { streamSession, reasonPreview, type Session, type StreamText } from './evaluator-stream'
export { streamSession } from './evaluator-stream'
import {
  generateListeningTip,
  listeningModels,
  prepareListeningEnvironment
} from '../listening-suggestions'
import { listeningPrompt } from './evaluation'
import type { ListeningBotContext } from './bot-context'
import type { listeningTrace } from './trace'

type Trace = ReturnType<typeof listeningTrace>
export type Evaluate = (
  context: ListeningContext,
  signal: AbortSignal,
  heard: number,
  preview?: StreamText
) => Promise<ListeningDecision>

async function openStream(
  model: string,
  env: NodeJS.ProcessEnv | undefined,
  signal: AbortSignal,
  provider: 'codex' | 'antigravity' | 'claude'
): Promise<Session> {
  const cwd = await mkdtemp(join(tmpdir(), 'knotport-listening-'))
  const cleanup = (): void => {
    void rm(cwd, { recursive: true, force: true }).catch(() => undefined)
  }
  try {
    const program = provider === 'antigravity' ? 'agy' : provider
    const binary = await managedGenerationBinary(
      provider,
      { binary: program },
      { kind: 'local', cwd, env }
    )
    signal.throwIfAborted()
    if (provider === 'codex') {
      const { openCodexEvaluator } = await import('./codex-evaluator')
      signal.throwIfAborted()
      return await openCodexEvaluator(binary ?? program, cwd, env, model, signal, cleanup)
    }
    const common = [
      '--input-format',
      'stream-json',
      '--output-format',
      'stream-json',
      '--disable-slash-commands',
      '--model',
      model
    ]
    const child = spawnSourceControlAgent({
      binary: binary ?? program,
      cwd,
      env,
      useCwdForNative: true,
      stdinMode: 'pipe',
      args:
        provider === 'antigravity'
          ? [
              ...common,
              '--settings',
              JSON.stringify(antigravityToolFreeSettings(true, true)),
              '--print',
              ''
            ]
          : [
              ...common,
              '--print',
              '--verbose',
              '--include-partial-messages',
              '--no-session-persistence',
              ...claudeTextGenerationToolArgs({ toolFree: true }),
              ...claudeBackgroundArgs()
            ]
    })
    return streamSession(child, cleanup, provider)
  } catch (error) {
    cleanup()
    throw error
  }
}

// A lease owns this evaluator exclusively. There is no process-wide session pool.
export function createEvaluator(
  store: Parameters<typeof generateListeningTip>[0],
  resolvers: Parameters<typeof generateListeningTip>[1],
  model: string,
  host: ListeningBotContext,
  trace: Trace,
  refresh: () => Promise<void>,
  open = openStream
) {
  const life = new AbortController()
  const params = listeningModels(store).get(model)
  if (!params) {
    throw new Error('Listening model unavailable')
  }
  let live: Session | undefined
  const warm = async (): Promise<Session | undefined> => {
    const ready = await prepareListeningEnvironment(host, params.agentId, resolvers)
    if (
      !ready.ok ||
      (params.agentId !== 'claude' &&
        params.agentId !== 'antigravity' &&
        params.agentId !== 'codex') ||
      life.signal.aborted
    ) {
      return
    }
    const session = await open(params.model, ready.env, life.signal, params.agentId)
    if (life.signal.aborted) {
      session.close()
      return
    }
    live = session
    return session
  }
  let transport = warm().catch(() => undefined)
  const evaluate: Evaluate = async (context, signal, heard, preview) => {
    const active = AbortSignal.any([signal, life.signal])
    await refresh()
    active.throwIfAborted()
    const current = listeningModels(store).get(model)
    if (current?.agentId !== params.agentId || current.model !== params.model) {
      dispose()
      throw new Error('Listening model changed')
    }
    // Speculation never blocks the final stream or pollutes its conversation.
    const session = context.provisional ? undefined : await transport
    active.throwIfAborted()
    if (session) {
      const prompt = listeningPrompt(host, context)
      trace('dispatch', {
        mode: 'warm',
        bytes: Buffer.byteLength(prompt),
        finalToDispatchMs: Math.round(performance.now() - heard)
      })
      try {
        let partial = ''
        let shown = ''
        const output = await session.run(prompt, active, (delta) => {
          if (active.aborted || !delta || partial.length > 4096) {
            return
          }
          if (!partial) {
            trace('first-output')
          }
          partial += delta
          const next = reasonPreview(partial)
          if (next && next !== shown) {
            shown = next
            preview?.(next)
          }
        })
        if (!partial) {
          trace('first-output')
        }
        active.throwIfAborted()
        const decision = parseListeningDecision(output)
        if (!decision) {
          throw new Error('Invalid decision')
        }
        return decision
      } catch {
        preview?.('')
        session.close()
        live = undefined
        transport =
          active.aborted && !life.signal.aborted
            ? warm().catch(() => undefined)
            : Promise.resolve(undefined)
        active.throwIfAborted()
      }
    }
    return generateListeningTip(store, resolvers, model, host, context, active, trace, heard)
  }
  function dispose(): void {
    life.abort()
    live?.close()
    live = undefined
  }
  return { evaluate, dispose }
}
