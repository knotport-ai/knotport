import { watchListeningItems } from './listening-items'
import { translate } from '@/i18n/i18n'
import { useEffect } from 'react'
import { toast } from 'sonner'
import { useAppStore } from '@/store'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import { openBotSession } from '../bots/bot-session-open'
import {
  clearListening,
  appendListening,
  changeListening,
  handleTipAction,
  commitListening,
  updateListeningThread,
  useListening,
  useListeningLevel
} from './listening-store'
import { evaluationLabel, evaluationControlLabel, stoppedStage } from './listening-stage'
import { localPrompt } from './listening-coach'
import { speechSegmentKey } from '../../../../shared/speech/listening-protocol'

/** Lives above the tabs so switching chats never opens a second microphone. */
export default function ListeningController(): null {
  useEffect(watchListeningItems, [])
  const active = useListening((s) => s.active)
  const thread = useListening((s) => (s.active ? s.threads[s.active.id] : undefined))
  const enabled = useAppStore((s) => {
    if (!active || !s.settings?.voice?.enabled) {
      return false
    }
    const tabs = s.unifiedTabsByWorktree[folderWorkspaceKey(active.bot.folderWorkspaceId)]
    return (
      tabs?.some((tab) => tab.contentType === 'agent-session' && tab.entityId === active.id) ??
      false
    )
  })
  const bridge = window.api.speech.listening
  useEffect(() => {
    if (!enabled && active) {
      changeListening(active.id, 'stop')
    }
  }, [active, enabled])
  useEffect(() => {
    if (!bridge) {
      return
    }
    const offReset = bridge.onReset(clearListening)
    const unsubscribe = bridge.onAction((id, action, rowId) => {
      const session = useListening.getState().active
      if (!session || id !== session.id) {
        return
      }
      if ((action === 'draft' || action === 'return') && session.floating) {
        useListening.setState({ active: { ...session, floating: false } })
      }
      if (action === 'draft' || action === 'save' || action === 'dismiss') {
        if (rowId) {
          handleTipAction(id, rowId, action)
          if (action === 'draft') {
            openBotSession(session.bot, id)
          }
        }
      } else if (action === 'return') {
        openBotSession(session.bot, id)
      } else {
        changeListening(id, action)
      }
    })
    return () => {
      unsubscribe()
      offReset()
    }
  }, [bridge])
  useEffect(() => {
    if (!bridge || !active || !thread || (active.phase === 'starting' && !active.startup)) {
      return
    }
    const { id, source, phase } = active
    const latest = thread.rows.at(-1)
    const last = latest && !thread.withdrawn?.includes(latest.message.id) ? latest : undefined
    const sync = (): void => {
      void bridge
        .widget({
          id,
          source,
          caption:
            active.floating && phase === 'live'
              ? active.replyPreview ||
                (!active.stage || active.stage === 'provisional' ? active.preview : undefined)
              : undefined,
          run: active.run,
          stage: active.stage,
          stageLabel: evaluationLabel(active.stage),
          stoppedLabel: evaluationLabel(stoppedStage(active.stage)),
          controlLabel: evaluationControlLabel(active.stage),
          hasDraft: !!last?.tip.draft,
          paused: phase === 'paused',
          floating: active.floating,
          startup: active.startup,
          elapsedMs: active.elapsedMs,
          startedAt: active.startedAt,
          unread: thread.unread,
          rowId: last?.message.id,
          saved: last?.saved,
          latest: last?.tip && !last.dismissed ? `${last.tip.reason}\n${last.tip.draft}` : '',
          dark: document.documentElement.classList.contains('dark')
        })
        .catch(() => {
          if (useListening.getState().active?.run === active.run) {
            changeListening(id, 'stop')
            toast.error(
              translate('listeningCopilot.widget', 'Widget unavailable. Listening stopped.')
            )
          }
        })
    }
    sync()
    const observer = new MutationObserver(sync)
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
    return () => observer.disconnect()
  }, [bridge, active, thread])
  const owner = thread?.session
  useEffect(() => {
    if (!bridge || !owner || !enabled) {
      return
    }
    const { id } = owner
    const session = useListening.getState().active
    if (!session || session.id !== id) {
      return
    }
    const { bundle, mic, ai, generation } = session
    let run = session.run
    let disposed = false
    let started = false
    const current = (): boolean => !disposed && useListening.getState().active?.run === run
    const fail = (message: string, settings?: 'microphone' | 'screen'): void => {
      if (current()) {
        changeListening(id, 'stop')
        updateListeningThread(id, (thread) => ({ ...thread, failure: message, settings }))
        toast.error(message, { duration: 12000 })
      }
    }
    const unavailable = (): void =>
      fail(
        'Listening stopped. Check the selected app, Audio Capture permission and local speech runtime.'
      )
    const revisions = new Map<string, number>()
    let epoch = 0
    const offSpeech = bridge.onSpeech((token, event) => {
      if (!current() || token !== run) {
        return
      }
      if (event.kind === 'error') {
        return fail(event.message, event.settings)
      }
      const state = useListening.getState().active
      if (!state || state.phase === 'paused') {
        return
      }
      if (event.kind === 'level') {
        useListeningLevel.setState({ run, level: event.level, hearing: event.hearing })
        return
      }
      if (event.kind === 'progress' && state.phase === 'starting') {
        const label = {
          checking: 'Checking local speech models',
          downloading: 'Downloading local speech models',
          starting: 'Starting speech engine…'
        }[event.stage]
        const percent =
          event.stage === 'starting'
            ? 100
            : Math.min(99, Math.floor((100 * event.bytes) / event.total))
        const detail = `${percent}% · ${Math.round(event.bytes / 1e6)} / ${Math.round(event.total / 1e6)} MB`
        useListening.setState({
          active: {
            ...state,
            startup: {
              label: translate('listeningCopilot.prepareSpeech', 'Preparing speech'),
              detail: `${label} · ${detail}`,
              percent
            }
          }
        })
        return
      }
      if (event.kind === 'waiting') {
        useListening.setState({
          active: {
            ...state,
            phase: 'waiting',
            startup: undefined,
            startedAt: state.startedAt ?? Date.now(),
            preview: undefined,
            status: translate('listeningCopilot.waiting', 'Listening (waiting for audio…)'),
            settings: undefined
          }
        })
        return
      }
      if (event.kind === 'live') {
        appendListening(run)
        return
      }
      if (event.kind === 'status') {
        useListening.setState({
          active: { ...state, status: event.message || undefined, settings: event.settings }
        })
        return
      }
      if (event.kind === 'intent' && ai && (state.phase === 'live' || state.phase === 'waiting')) {
        useListening.setState({
          active: {
            ...state,
            stage: event.stage,
            replyPreview:
              event.replyPreview ?? (event.stage === 'delayed' ? state.replyPreview : undefined),
            evaluationControl: undefined
          }
        })
        if (event.commit) {
          commitListening(run, event.commit)
        }
        return
      }
      if (event.kind !== 'utterance' || state.phase !== 'live') {
        return
      }
      const key = speechSegmentKey(event)
      if ((event.epoch ?? 0) < epoch) {
        return
      }
      epoch = event.epoch ?? 0
      if (event.revision <= (revisions.get(key) ?? 0)) {
        return
      }
      revisions.set(key, event.final ? Infinity : event.revision)
      if (revisions.size > 128) {
        revisions.delete(revisions.keys().next().value!)
      }
      const text = event.text.trim().replace(/\s+/g, ' ')
      if (!text) {
        return
      }
      const preview = Array.from(text).slice(-100).join('')
      if (preview !== state.preview) {
        const stage =
          state.stage === 'accepted' || state.stage === 'canceled' ? undefined : state.stage
        useListening.setState({ active: { ...state, preview, stage } })
      }
      // Offline suggestions are local only. They never gate a model evaluation.
      if (!ai && event.final && !event.evidence?.echo) {
        const tip = localPrompt(text)
        if (tip) {
          if (!event.roomMic && event.speaker === 'unassigned') {
            delete tip.task
          }
          appendListening(run, tip)
        }
      }
    })
    const listen = (resume: boolean): void => {
      if (useAppStore.getState().dictationState !== 'idle') {
        return fail('Finish dictation before listening.')
      }
      const token = run
      started = true
      const task = resume
        ? bridge.control(id, 'resume', run)
        : bridge.start({ id, run, bundle, mic, generation, ai, provisional: session.provisional })
      void task.catch(unavailable)
      // Register the widget after the start IPC, even before a permission
      // prompt or the first model progress event finishes.
      const pending = useListening.getState().active
      if (pending?.run === token && pending.phase === 'starting' && !pending.startup) {
        useListening.setState({
          active: {
            ...pending,
            startup: {
              label: translate('listeningCopilot.prepareSpeech', 'Preparing speech'),
              detail: pending.source.slice(0, 80),
              percent: 0
            }
          }
        })
      }
    }
    const release = (): void => {
      if (disposed) {
        return
      }
      disposed = true
      offSpeech()
      unsubscribe()
      if (started) {
        void bridge
          .control(id, 'stop', run)
          .catch(() =>
            toast.error(
              translate(
                'listeningCopilot.exit',
                'Could not confirm Listening stopped. Quit the app.'
              )
            )
          )
      }
      void bridge.widget(null).catch(() => undefined)
    }
    const unsubscribe = useListening.subscribe(
      ({ active: next, threads }, { active: prev, threads: before }) => {
        if (next?.id !== id) {
          return release()
        }
        if (next.evaluationControl && next.evaluationControl !== prev?.evaluationControl) {
          void bridge.control(id, next.evaluationControl, run).catch(unavailable)
        }
        if (
          ai &&
          next.phase === 'live' &&
          (prev?.phase !== 'live' ||
            next.userMessages !== prev.userMessages ||
            threads[id]?.rows !== before[id]?.rows)
        ) {
          const delegated = threads[id]!.rows.flatMap((row) =>
            row.intentId && row.answer?.delegation && row.answer.delegation !== 'pending'
              ? [row.intentId]
              : []
          ).slice(-5)
          void bridge
            .history(run, { userMessages: next.userMessages, delegated })
            .catch(unavailable)
        }
        if (next.phase === 'paused' && prev?.phase !== 'paused') {
          void bridge.control(id, 'pause', run).catch(unavailable)
        } else if (next.run !== run) {
          run = next.run
          revisions.clear()
          epoch = 0
          listen(true)
        }
      }
    )
    // Strict Mode retires its probe before any audio or model access.
    queueMicrotask(() => {
      if (current() && !started) {
        listen(false)
      }
    })
    return release
  }, [bridge, enabled, owner])
  return null
}
