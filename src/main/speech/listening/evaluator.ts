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
import type { SpawnedSourceControlAgentProcess } from '../../text-generation/source-control-text-generation-types'
import {
  generateListeningTip,
  listeningModels,
  prepareListeningEnvironment
} from '../listening-suggestions'
import { listeningPrompt } from './evaluation'
import type { ListeningBotContext } from './bot-context'
import type { listeningTrace } from './trace'

type Trace = ReturnType<typeof listeningTrace>
type Session = { run(prompt: string, signal: AbortSignal): Promise<string>; close(): void }
export type Evaluate = (
  context: ListeningContext,
  signal: AbortSignal,
  heard: number
) => Promise<ListeningDecision>

// Exactly one outstanding request per transport. Retire the entire stream on
// cancellation so a late result can never be mistaken for another turn.
export function streamSession(
  child: SpawnedSourceControlAgentProcess,
  cleanup: () => void
): Session {
  let pending: ReturnType<typeof Promise.withResolvers<string>> | undefined
  let closed = false
  let buffer = ''
  function close(): void {
    if (closed) {
      return
    }
    closed = true
    pending?.reject(new Error('Listening stream closed'))
    pending = undefined
    child.stdin?.end()
    child.kill()
    cleanup()
  }
  child.once('error', close)
  child.once('close', close)
  child.once('exit', close)
  child.stdin?.on('error', close)
  child.stderr?.resume()
  child.stdout?.setEncoding('utf8')
  child.stdout?.on('data', (chunk: string) => {
    if (closed) {
      return
    }
    buffer += chunk
    if (buffer.length > 1024 * 1024) {
      return close()
    }
    const lines = buffer.split('\n')
    buffer = lines.pop() ?? ''
    for (const line of lines) {
      if (!line.trim()) {
        continue
      }
      try {
        const event = JSON.parse(line)
        if (event.type === 'control_request') {
          return close()
        }
        if (event.type !== 'result') {
          continue
        }
        if (!pending || event.is_error || typeof event.result !== 'string') {
          return close()
        }
        pending.resolve(event.result)
        pending = undefined
      } catch {
        return close()
      }
    }
  })
  void child.ready?.catch(close)
  return {
    close,
    async run(prompt, signal) {
      signal.throwIfAborted()
      if (closed || pending || !child.stdin) {
        throw new Error('Listening stream unavailable')
      }
      const request = Promise.withResolvers<string>()
      pending = request
      signal.addEventListener('abort', close, { once: true })
      try {
        child.stdin.write(
          `${JSON.stringify({ type: 'user', message: { role: 'user', content: prompt } })}\n`
        )
        return await request.promise
      } finally {
        signal.removeEventListener('abort', close)
      }
    }
  }
}

async function openClaude(
  model: string,
  env: NodeJS.ProcessEnv | undefined,
  signal: AbortSignal
): Promise<Session> {
  const cwd = await mkdtemp(join(tmpdir(), 'knotport-listening-'))
  const cleanup = (): void => {
    void rm(cwd, { recursive: true, force: true }).catch(() => undefined)
  }
  try {
    const binary = await managedGenerationBinary(
      'claude',
      { binary: 'claude' },
      { kind: 'local', cwd, env }
    )
    signal.throwIfAborted()
    const child = spawnSourceControlAgent({
      binary: binary ?? 'claude',
      cwd,
      env,
      useCwdForNative: true,
      stdinMode: 'pipe',
      args: [
        '--print',
        '--verbose',
        '--input-format',
        'stream-json',
        '--output-format',
        'stream-json',
        '--no-session-persistence',
        '--disable-slash-commands',
        '--model',
        model,
        ...claudeTextGenerationToolArgs({ toolFree: true }),
        ...claudeBackgroundArgs()
      ]
    })
    return streamSession(child, cleanup)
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
  open = openClaude
) {
  const life = new AbortController()
  const params = listeningModels(store).get(model)
  if (!params) {
    throw new Error('Listening model unavailable')
  }
  let live: Session | undefined
  const warm = async (): Promise<Session | undefined> => {
    const ready = await prepareListeningEnvironment(host, params.agentId, resolvers)
    if (!ready.ok || params.agentId !== 'claude' || life.signal.aborted) {
      return
    }
    const session = await open(params.model, ready.env, life.signal)
    if (life.signal.aborted) {
      session.close()
      return
    }
    live = session
    return session
  }
  let transport = warm().catch(() => undefined)
  const evaluate: Evaluate = async (context, signal, heard) => {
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
        const output = await session.run(prompt, active)
        active.throwIfAborted()
        const decision = parseListeningDecision(output)
        if (!decision) {
          throw new Error('Invalid decision')
        }
        return decision
      } catch {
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
