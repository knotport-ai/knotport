import type { createIntentLoop } from '../speech/listening/intent-loop'
import {
  recordAllSource,
  type ListeningLoopEvent,
  type ListeningStage
} from '../../shared/speech/listening'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import { app, systemPreferences, BrowserWindow, type IpcMainInvokeEvent } from 'electron'
import { runProcess } from '@knotport/process-host'
import { join, sep } from 'node:path'
import { z } from 'zod'
import { readTranscript, startTranscript } from '../speech/listening/transcript'
import type { ListeningBotContext } from '../speech/listening/bot-context'
import { ListeningPipeline } from '../speech/listening/pipeline'
import { microphoneGuidance } from '../speech/listening/permissions'
import { listeningGeneration, onListeningAccountChange } from '../speech/listening/account'
import { abortWhenRendererGone } from './renderer-requests/renderer-lifetime-abort'
import type { IpcHandleRegistrar } from './lazy-ipc-handle-group'

const bundle = lazyZodSchema(() => z.string().regex(/^[\w.-]{1,255}$/))
const startSchema = lazyZodSchema(() =>
  z.object({
    id: z.string().min(1).max(256),
    run: z.string().startsWith('listening-').max(128),
    bundle: z.union([bundle, z.literal(recordAllSource)]),
    mic: z.boolean(),
    generation: z.number().int(),
    provisional: z.boolean().optional(),
    ai: z.string().max(256).nullable()
  })
)
type Lease = {
  id: string
  run: string
  ai: string | null
  stage?: ListeningStage
  loop?: ReturnType<typeof createIntentLoop>
  begin: () => void
  revoke: () => void
  host?: ListeningBotContext
  paused: boolean
  transcript?: Awaited<ReturnType<typeof startTranscript>>
  pipeline: ListeningPipeline
  dispose: () => void
}
export function registerListeningCapture(
  ipc: IpcHandleRegistrar,
  owner: (event: IpcMainInvokeEvent) => BrowserWindow,
  clear: (key: number) => void,
  onLevel?: (key: number, level: number, hearing: boolean) => void,
  initialize?: (id: string, model: string) => Promise<ListeningBotContext>,
  createLoop?: (
    id: string,
    model: string,
    host: ListeningBotContext,
    provisional: boolean,
    trace: ListeningPipeline['trace'],
    emit: (event: ListeningLoopEvent) => void,
    revoke: () => void
  ) => ReturnType<typeof createIntentLoop>
) {
  const sessions = new Map<number, Lease>()
  const exits = new Map<number, Promise<void>>()
  const runtime = join(
    app.isPackaged ? join(process.resourcesPath, 'app.asar.unpacked') : app.getAppPath(),
    'out/main/listening-runtime'
  )
  function stop(key: number): Promise<void> {
    const lease = sessions.get(key)
    if (lease) {
      sessions.delete(key)
      lease.pipeline.trace?.('abort', { gate: 'stop' })
      lease.loop?.dispose()
      lease.dispose()
      clear(key)
      const exit = Promise.all([
        exits.get(key),
        lease.pipeline.stop(),
        lease.transcript?.drain()
      ]).then(() => undefined)
      exits.set(key, exit)
      void exit.then(() => {
        if (exits.get(key) === exit) {
          exits.delete(key)
        }
      })
    }
    return exits.get(key) ?? Promise.resolve()
  }
  const stopAll = async (): Promise<void> => {
    for (const key of sessions.keys()) {
      void stop(key)
    }
    await Promise.all(exits.values())
  }
  app.on('before-quit', () => void stopAll())
  onListeningAccountChange(async () => {
    const done = stopAll()
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) {
        win.webContents.send('listening:reset')
      }
    }
    await done
  })
  ipc.handle('listening:transcript', (event, id: unknown, mode: unknown) => {
    owner(event)
    return readTranscript(startSchema.shape.id.parse(id), z.enum(['check', 'read']).parse(mode))
  })
  ipc.handle('listening:sources', async (event) => {
    owner(event)
    const generation = listeningGeneration()
    const { stdout, code } = await runProcess({
      program: join(runtime, 'listening-capture'),
      args: ['sources'],
      timeoutMs: 5000
    })
    if (code !== 0) {
      throw new Error('Listening helper unavailable')
    }
    const sources = z
      .array(z.object({ bundle: z.string(), name: z.string() }))
      .parse(JSON.parse(stdout))
      .filter((s) => bundle.safeParse(s.bundle).success && s.name.length > 0)
      .sort((a, b) => a.name.localeCompare(b.name))
    return { sources, generation }
  })
  ipc.handle('listening:start', async (event, input: unknown) => {
    const win = owner(event)
    const key = win.id
    const { id, run, bundle, mic, generation, ai, provisional } = startSchema.parse(input)
    const cache = join(app.getPath('userData'), 'Cache', 'listening-v3')
    if (
      (bundle === recordAllSource && !mic) ||
      generation !== listeningGeneration() ||
      process.platform !== 'darwin' ||
      sessions.has(key) ||
      (!app.isPackaged && cache.startsWith(app.getAppPath() + sep))
    ) {
      throw new Error('Listening unavailable')
    }
    const lifetime = abortWhenRendererGone(event.sender)
    const close = (): void => {
      if (!event.sender.isDestroyed()) {
        event.sender.send('listening:control', id, 'stop')
      }
      void stop(key)
    }
    const storageFailure = (): void => {
      if (sessions.get(key) !== lease) {
        return
      }
      if (!event.sender.isDestroyed()) {
        event.sender.send('listening:speech', lease.run, {
          kind: 'error',
          message:
            'Listening stopped. Could not save the private transcript. Check disk space and access.'
        })
      }
      void stop(key)
    }
    const pipeline = new ListeningPipeline(run, {
      runtime,
      cache,
      bundle,
      mic,
      emit: (token, message) => {
        if (sessions.get(key)?.pipeline !== pipeline) {
          return
        }
        if (message.kind === 'utterance' && token === lease.run && !lease.paused) {
          if (message.final) {
            void lease.transcript?.append(token, message)?.catch(storageFailure)
          }
          lease.loop?.hear(message)
        }
        if (!event.sender.isDestroyed()) {
          event.sender.send('listening:speech', token, message)
        }
        if (message.kind === 'waiting') {
          lease.loop?.invalidate()
        }
        if (message.kind === 'level') {
          onLevel?.(key, message.level, message.hearing)
        }
        if (message.kind === 'error') {
          void stop(key)
        }
      }
    })
    const eventSender = event.sender
    const lease: Lease = {
      id,
      run,
      ai,
      paused: false,
      revoke: close,
      begin() {
        if (!lease.host || !ai || !createLoop) {
          return
        }
        const token = lease.run
        lease.loop = createLoop(
          id,
          ai,
          lease.host,
          provisional === true,
          (...args) => pipeline.trace(...args),
          (event) => {
            if (
              sessions.get(key) === lease &&
              !lease.paused &&
              lease.run === token &&
              !eventSender.isDestroyed()
            ) {
              eventSender.send('listening:speech', token, event)
            }
          },
          close
        )
      },
      pipeline,
      dispose: () => {
        win.off('close', close)
        lifetime.dispose()
      }
    }
    sessions.set(key, lease)
    win.once('close', close)
    lifetime.signal.addEventListener('abort', () => void stop(key), { once: true })
    await exits.get(key)
    if (sessions.get(key) !== lease) {
      return
    }
    if (mic && !(await systemPreferences.askForMediaAccess('microphone').catch(() => false))) {
      if (sessions.get(key) === lease) {
        event.sender.send('listening:speech', run, {
          kind: 'error',
          message: microphoneGuidance,
          settings: 'microphone'
        })
        await stop(key)
      }
      return
    }
    if (sessions.get(key) !== lease) {
      return
    }
    if (ai !== null) {
      try {
        if (!initialize) {
          throw new Error('Listening context unavailable')
        }
        lease.host = await initialize(id, ai)
      } catch {
        if (sessions.get(key) === lease) {
          await stop(key)
          throw new Error('Listening context unavailable')
        }
      }
      if (sessions.get(key) !== lease) {
        return
      }
    }
    try {
      lease.transcript = await startTranscript(id, generation)
    } catch {
      storageFailure()
      return
    }
    if (sessions.get(key) === lease) {
      try {
        lease.begin()
        await pipeline.start()
      } catch {
        await stop(key)
        throw new Error('Listening unavailable')
      }
    }
  })
  ipc.handle('listening:command', async (event, id: unknown, command: unknown, run: unknown) => {
    const key = owner(event).id
    const lease = sessions.get(key)
    if (!lease) {
      return exits.get(key)
    }
    if (lease.id !== id) {
      return
    }
    if (command === 'stop') {
      return stop(key)
    }
    if ((command === 'retry' || command === 'cancel') && lease.run === run && !lease.paused) {
      lease.loop?.[command]()
      return
    }
    if (command === 'pause' && lease.run === run) {
      lease.pipeline.trace?.('abort', { gate: 'pause' })
      lease.loop?.dispose()
      lease.loop = undefined
      lease.host = undefined
      lease.paused = true
      return lease.pipeline.pause()
    }
    if (command === 'resume' && lease.paused) {
      const next = startSchema.shape.run.parse(run)
      if (lease.ai) {
        const host = await initialize?.(id, lease.ai)
        if (!host || sessions.get(key) !== lease || !lease.paused) {
          return
        }
        lease.host = host
      }
      lease.stage = undefined
      lease.run = next
      lease.paused = false
      try {
        lease.begin()
        return await lease.pipeline.resume(lease.run)
      } catch {
        await stop(key)
        throw new Error('Listening unavailable')
      }
    }
    throw new Error('Invalid Listening command')
  })
  return { sessions, stop }
}
