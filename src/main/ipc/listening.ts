import { SOURCE_CONTROL_GENERATION_TIMEOUT_MS } from '../text-generation/execution/source-control-generation-limits'
import { listeningLimits } from '../../shared/speech/listening'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import { registerListeningCapture } from './listening-capture'
import { BrowserWindow, type IpcMainInvokeEvent } from 'electron'
import { z } from 'zod'
import type { KnotportRuntimeService } from '../runtime/knotport-runtime'
import type { Store } from '../persistence/loading-store/store'
import type { CommitMessageAgentEnvironmentResolvers } from '../text-generation/execution/commit-message-agent-environment'
import { createListeningWidget } from '../speech/listening-widget'
import {
  generateListeningTip,
  listeningModelPicker,
  listeningModels
} from '../speech/listening-suggestions'
import { abortWhenRendererGone } from './renderer-requests/renderer-lifetime-abort'
import { isTrustedUIRendererMainFrame } from './ui'
import type { IpcHandleRegistrar } from './lazy-ipc-handle-group'

const contextSchema = lazyZodSchema(() => {
  const timedText = z.object({
    timestamp: z.number().int().nonnegative(),
    text: z.string().trim().min(1).max(listeningLimits.text)
  })
  return z
    .object({
      transcript: z
        .array(timedText.extend({ source: z.enum(['remote', 'room-mic', 'local-mic']) }))
        .min(1)
        .max(listeningLimits.finals),
      newCount: z.number().int().positive(),
      suggestions: z
        .array(
          z.object({
            id: z.string().min(1).max(128),
            reason: z.string().max(240),
            draft: z.string().max(320),
            editable: z.boolean()
          })
        )
        .max(listeningLimits.suggestions),
      userMessages: z.array(timedText).max(listeningLimits.messages),
      canCreate: z.boolean()
    })
    .refine((context) => context.newCount <= context.transcript.length)
})

const widgetSchema = lazyZodSchema(() =>
  z.object({
    id: z.string().min(1).max(256),
    source: z.string().max(180),
    paused: z.boolean(),
    floating: z.boolean().optional(),
    startup: z
      .object({
        label: z.string().max(100),
        detail: z.string().max(80),
        percent: z.number().min(0).max(100)
      })
      .optional(),
    elapsedMs: z.number().nonnegative().optional(),
    startedAt: z.number().nonnegative().optional(),
    unread: z.number().int().nonnegative(),
    rowId: z.string().max(128).optional(),
    saved: z.boolean().optional(),
    latest: z.string().max(800),
    dark: z.boolean()
  })
)

function requireOwner(event: IpcMainInvokeEvent): BrowserWindow {
  const win = BrowserWindow.fromWebContents(event.sender)
  if (!win || !isTrustedUIRendererMainFrame(event)) {
    throw new Error('Only the owner window can listen')
  }
  return win
}

export function registerListeningHandlers(
  ipc: IpcHandleRegistrar,
  store: Store,
  runtime: KnotportRuntimeService,
  resolvers?: CommitMessageAgentEnvironmentResolvers
): void {
  const widgets = new Map<number, ReturnType<typeof createListeningWidget>>()
  const requests = new Map<number, { id: string; abort: AbortController }>()
  const cancel = (key: number): void => {
    requests.get(key)?.abort.abort()
  }
  const capture = registerListeningCapture(
    ipc,
    requireOwner,
    (key) => {
      cancel(key)
      widgets.get(key)?.update(null)
    },
    cancel,
    (key, level, hearing) => widgets.get(key)?.level(level, hearing),
    async (id, model) => {
      if (!listeningModels(store).has(model)) {
        throw new Error('Listening model unavailable')
      }
      const { readListeningBotContext } = await import('../speech/listening/bot-context')
      return readListeningBotContext(runtime, id)
    }
  )
  ipc.handle('listening:models', (event, botId: unknown) => {
    requireOwner(event)
    const bot = runtime.bots.list().find((candidate) => candidate.id === botId)
    if (!bot || bot.paused || bot.hostId !== 'local') {
      throw new Error('Listening requires an active local Bot')
    }
    return listeningModelPicker(store, bot)
  })
  ipc.handle('listening:widget', (event, input: unknown) => {
    const win = requireOwner(event)
    const state = widgetSchema.nullable().parse(input)
    if (state && capture.sessions.get(win.id)?.id !== state.id) {
      return
    }
    let widget = widgets.get(win.id)
    if (!widget && state) {
      const id = win.id
      const current = createListeningWidget(win, () => void capture.stop(id))
      const lifetime = abortWhenRendererGone(event.sender)
      lifetime.signal.addEventListener(
        'abort',
        () => {
          current.dispose()
          widgets.delete(id)
        },
        { once: true }
      )
      widgets.set(id, current)
      widget = current
    }
    widget?.update(state)
  })
  ipc.handle('listening:cancel', (event, id: unknown) => {
    const request = requests.get(requireOwner(event).id)
    if (request && request.id === id) {
      request.abort.abort()
    }
  })
  ipc.handle('listening:suggest', async (event, id: string, model: string, input: unknown) => {
    const key = requireOwner(event).id
    const lease = capture.sessions.get(key)
    if (
      !lease?.host ||
      lease.run !== id ||
      lease.paused ||
      lease.ai !== model ||
      typeof id !== 'string' ||
      id.length > 128 ||
      typeof model !== 'string'
    ) {
      throw new Error('Invalid suggestion request')
    }
    const context = contextSchema.parse(input)
    // The coach batches new finals while busy. A duplicate IPC must never
    // preempt its own run, even if the provider is still starting up.
    const previous = requests.get(key)
    if (previous?.id === id && !previous.abort.signal.aborted) {
      return { action: 'skip' }
    }
    previous?.abort.abort()
    const abort = new AbortController()
    const lifetime = abortWhenRendererGone(event.sender)
    // Allow the runner its full budget plus environment setup.
    let expired = false
    const timeout = setTimeout(() => {
      expired = true
      abort.abort()
    }, SOURCE_CONTROL_GENERATION_TIMEOUT_MS + 5000)
    requests.set(key, { id, abort })
    lifetime.signal.addEventListener('abort', () => abort.abort(), { once: true })
    try {
      const decision = await generateListeningTip(
        store,
        resolvers,
        model,
        lease.host,
        context,
        abort.signal
      )
      if (!abort.signal.aborted) {
        return decision
      }
    } catch {
      // Never leak provider errors or a DOMException through Electron IPC.
      // Pause, stop and renderer teardown intentionally retire this run.
      if (!abort.signal.aborted) {
        return { action: 'unavailable' }
      }
    } finally {
      clearTimeout(timeout)
      lifetime.dispose()
      if (requests.get(key)?.abort === abort) {
        requests.delete(key)
      }
    }
    return { action: expired ? 'unavailable' : 'skip' }
  })
}
