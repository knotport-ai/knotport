import type { watchListeningContext } from '../speech/listening/bot-context'
import { createEvaluator } from '../speech/listening/evaluator'
import { createIntentLoop } from '../speech/listening/intent-loop'
import { listeningLimits } from '../../shared/speech/listening'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import { registerListeningCapture } from './listening-capture'
import { BrowserWindow, type IpcMainInvokeEvent } from 'electron'
import { z } from 'zod'
import type { KnotportRuntimeService } from '../runtime/knotport-runtime'
import type { Store } from '../persistence/loading-store/store'
import type { CommitMessageAgentEnvironmentResolvers } from '../text-generation/execution/commit-message-agent-environment'
import { createListeningWidget } from '../speech/listening-widget'
import { listeningModelPicker, listeningModels } from '../speech/listening-suggestions'
import { abortWhenRendererGone } from './renderer-requests/renderer-lifetime-abort'
import { isTrustedUIRendererMainFrame } from './ui'
import type { IpcHandleRegistrar } from './lazy-ipc-handle-group'

const historySchema = lazyZodSchema(() =>
  z.object({
    userMessages: z
      .array(
        z.object({
          timestamp: z.number().int().nonnegative(),
          text: z.string().trim().min(1).max(listeningLimits.text)
        })
      )
      .max(listeningLimits.messages),
    delegated: z.array(z.string().min(1).max(128)).max(listeningLimits.suggestions)
  })
)

const widgetSchema = lazyZodSchema(() =>
  z.object({
    id: z.string().min(1).max(256),
    source: z.string().max(180),
    run: z.string().max(128).optional(),
    stage: z
      .enum([
        'provisional',
        'heard',
        'evaluating',
        'delayed',
        'canceled',
        'superseded',
        'timeout',
        'unavailable',
        'skip',
        'accepted'
      ])
      .optional(),
    caption: z.string().max(240).optional(),
    stageLabel: z.string().max(120).optional(),
    stoppedLabel: z.string().max(120).optional(),
    controlLabel: z.string().max(80).optional(),
    hasDraft: z.boolean().optional(),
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
  let observe: typeof watchListeningContext
  const capture = registerListeningCapture(
    ipc,
    requireOwner,
    (key) => {
      widgets.get(key)?.update(null)
    },
    (key, level, hearing) => widgets.get(key)?.level(level, hearing),
    async (id, model) => {
      const params = listeningModels(store).get(model)
      if (!params) {
        throw new Error('Listening model unavailable')
      }
      const { readListeningBotContext, watchListeningContext } =
        await import('../speech/listening/bot-context')
      observe = watchListeningContext
      return readListeningBotContext(runtime, id)
    },
    (id, model, host, provisional, trace, emit, revoke) => {
      const context = observe(runtime, id, host, () => loop.invalidate(), revoke)
      const evaluator = createEvaluator(store, resolvers, model, host, trace, context.refresh)
      const loop = createIntentLoop({ evaluate: evaluator.evaluate, trace, emit, provisional })
      const dispose = loop.dispose
      loop.dispose = () => {
        dispose()
        context.dispose()
        evaluator.dispose()
      }
      return loop
    }
  )
  store.onSettingsChanged?.((updates, settings) => {
    if (
      ![
        'activeCodexManagedAccountId',
        'activeCodexManagedAccountIdsByRuntime',
        'codexManagedAccounts',
        'activeClaudeManagedAccountId',
        'activeClaudeManagedAccountIdsByRuntime',
        'claudeManagedAccounts',
        'agentDefaultEnv',
        'agentCmdOverrides',
        'disabledTuiAgents',
        'sourceControlAi',
        'commitMessageAi'
      ].some((key) => key in updates) &&
      !('voice' in updates && !settings.voice?.enabled)
    ) {
      return
    }
    for (const lease of capture.sessions.values()) {
      if (lease.ai || !settings.voice?.enabled) {
        lease.revoke()
      }
    }
  })
  ipc.handle('listening:models', async (event, botId: unknown) => {
    requireOwner(event)
    const bot = runtime.bots.list().find((candidate) => candidate.id === botId)
    if (!bot || bot.paused || bot.hostId !== 'local') {
      throw new Error('Listening requires an active local Bot')
    }
    const limits = await runtime
      .getUsageRateLimits()
      ?.getState()
      .catch(() => null)
    return listeningModelPicker(store, bot, limits)
  })
  ipc.handle('listening:widget', (event, input: unknown) => {
    const win = requireOwner(event)
    const state = widgetSchema.nullable().parse(input)
    if (state && capture.sessions.get(win.id)?.id !== state.id) {
      return
    }
    const lease = capture.sessions.get(win.id)
    if (state?.run && lease?.run !== state.run) {
      return
    }
    if (lease && state?.stage && state.stage !== lease.stage) {
      lease.stage = state.stage
      lease.pipeline.trace(state.stage === 'accepted' ? 'append' : state.stage)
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
  ipc.handle('listening:history', (event, run: unknown, input: unknown) => {
    const lease = capture.sessions.get(requireOwner(event).id)
    if (lease?.loop && !lease.paused && lease.run === run) {
      lease.loop.history(historySchema.parse(input))
    }
  })
}
