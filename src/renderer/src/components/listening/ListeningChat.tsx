import { captureListeningMessages } from './listening-chat-context'
import { translate } from '@/i18n/i18n'
import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useState } from 'react'
import { insert, offerUndo, useReview, type Chat } from './ListeningReview'
import { toast } from 'sonner'
import { useAppStore } from '@/store'
import { listeningTimeline } from './listening-timeline'
import { useStructuredChatLiveSession } from '../native-chat/session/structured/use-structured-chat-live-session'
import type { NativeChatStructuredViewProps } from '../native-chat/native-chat-view-types'
import type { NativeChatLiveSession } from '../native-chat/session/terminal/read/native-chat-live-session-contract'
import { openBotSession } from '../bots/bot-session-open'
import { NativeChatAgentControls } from '../native-chat/messages/actions/NativeChatAgentControls'
import { NativeChatBotNeedsYouCard } from '../native-chat/bot-items/NativeChatBotNeedsYouCard'
import { BotAvatar } from '../bots/BotAvatar'
import { reviewable, changeListening, useListening, updateListeningThread } from './listening-store'

export { ListeningReview } from './ListeningReview'

export const ListeningChatContext = createContext<Chat | null>(null)

export function useListeningChat(
  props: Pick<NativeChatStructuredViewProps, 'target' | 'isVisible' | 'sessionId'>,
  composer: Chat['composer'],
  [controller, phase, agent, online]: [
    Parameters<typeof useStructuredChatLiveSession>[0],
    Parameters<typeof useStructuredChatLiveSession>[1],
    NativeChatLiveSession['agent'],
    boolean
  ]
) {
  const base = useStructuredChatLiveSession(controller, phase, props.sessionId, agent, online)
  const id = props.target.kind === 'local' ? base.sessionId : null
  const visible = props.isVisible && !base.returnToLive
  const thread = useListening((s) => (id ? s.threads[id] : undefined))
  const rows = thread?.rows
  const run = useListening((s) => (s.active?.id === id && s.active.ai ? s.active.run : null))
  useEffect(() => {
    if (id && run && !base.returnToLive) {
      captureListeningMessages(id, base.messages)
    }
  }, [id, run, base.messages, base.returnToLive])
  const listening = useMemo(() => (id && rows ? { id, composer } : null), [id, composer, rows])
  useEffect(() => {
    if (!id || !visible || !thread?.unread) {
      return
    }
    const read = (): void => {
      if (document.visibilityState === 'visible' && document.hasFocus()) {
        changeListening(id, 'read')
      }
    }
    read()
    window.addEventListener('focus', read)
    document.addEventListener('visibilitychange', read)
    return () => {
      window.removeEventListener('focus', read)
      document.removeEventListener('visibilitychange', read)
    }
  }, [id, visible, thread?.unread])
  useEffect(() => {
    if (!visible || !id) {
      return
    }
    return () => {
      if (useReview.getState().open?.id === id) {
        useReview.setState({ open: null })
      }
    }
  }, [id, visible])
  useEffect(() => {
    if (!listening || !visible || !thread?.pendingDraft) {
      return
    }
    const current = useListening.getState().threads[listening.id]
    if (current?.pendingDraft !== thread.pendingDraft) {
      return
    }
    const draft = current.rows.find((row) => row.message.id === current.pendingDraft)?.tip?.draft
    updateListeningThread(listening.id, (t) => ({ ...t, pendingDraft: undefined }))
    if (draft) {
      const undo = insert(listening, draft)
      if (undo) {
        offerUndo(undo)
      }
    }
  }, [listening, visible, thread?.pendingDraft])
  const timeline = thread?.timeline
  const display = useMemo(() => {
    if (
      !rows ||
      !timeline ||
      base.returnToLive ||
      base.status === 'loading' ||
      base.status === 'error'
    ) {
      return null
    }
    return listeningTimeline(timeline, base.messages, rows)
  }, [base.messages, base.status, base.returnToLive, rows, timeline])
  useLayoutEffect(() => {
    if (id && display && display.timeline !== timeline) {
      updateListeningThread(id, (current) =>
        current.timeline === timeline ? { ...current, timeline: display.timeline } : current
      )
    }
  }, [id, display, timeline])
  const session = useMemo<NativeChatLiveSession>(
    () =>
      display
        ? {
            ...base,
            messages: display.messages,
            status: base.status === 'empty' ? 'ready' : base.status
          }
        : base,
    [base, display]
  )
  return { session, listening, base }
}

export function ListeningMessage({
  id,
  scrollToTop
}: {
  id: string
  scrollToTop: () => void
}): React.JSX.Element | null {
  const chat = useContext(ListeningChatContext)
  const thread = useListening((s) => (chat ? s.threads[chat.id] : undefined))
  const [undo, setUndo] = useState<(() => boolean) | undefined>()
  const row = thread?.rows.find((r) => r.message.id === id)
  if (!chat || !thread || !row) {
    return null
  }
  const { bot } = thread.session
  const { tip, text, message } = row
  const current = reviewable(thread.rows, row, thread.withdrawn)
  const task = row.answer?.delegation || current ? tip.task : undefined
  const delegation = row.answer?.delegation
  const open = (): void => {
    if (!task) {
      return
    }
    useReview.setState({ open: { ...chat, rowId: id, scope: row.answer?.scope ?? task } })
    const app = useAppStore.getState()
    app.setRightSidebarTab('bot-activity')
    app.setRightSidebarOpen(true)
  }
  const fill = (): void => {
    if (undo) {
      if (!undo()) {
        toast.info(translate('listeningCopilot.kept', 'The draft changed. Your edits were kept.'))
      }
      setUndo(undefined)
    } else if (tip) {
      const restore = insert(chat, tip.draft)
      setUndo(() => restore)
    }
  }
  return (
    <div className="flex flex-col gap-1.5 text-sm leading-relaxed text-chat-foreground">
      <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
        <BotAvatar bot={bot} className="size-4.5" />
        {bot.name}
        {row.follows && (
          <span>
            {row.amendment
              ? translate('listeningCopilot.amendment', 'Review amendment')
              : translate('listeningCopilot.correction', 'Follow-up')}
          </span>
        )}
        {row.saved && <span>{translate('listeningCopilot.saved', '· Saved in this session')}</span>}
      </div>
      <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{text}</p>
      <NativeChatAgentControls
        markdown={text}
        timestamp={message.timestamp}
        onScrollToTop={scrollToTop}
        action={
          tip.draft && current ? (
            <button
              type="button"
              className="px-1 text-xs text-muted-foreground hover:text-foreground"
              onClick={fill}
            >
              {undo
                ? translate('listeningCopilot.undo', 'Undo')
                : translate('listeningCopilot.draft', 'Add to draft')}
            </button>
          ) : undefined
        }
      />
      {task &&
        (delegation === 'pending' ? (
          <span role="status" className="text-xs text-muted-foreground">
            {translate('listeningCopilot.sending', 'Delegating…')}
          </span>
        ) : delegation ? (
          <button
            type="button"
            className="self-start text-xs text-(--chat-link) hover:underline"
            onClick={() => openBotSession(delegation.bot, delegation.sessionId)}
          >
            {translate('listeningCopilot.openTask', 'Open task')} · {delegation.bot.name}
          </button>
        ) : row.answer ? (
          <button
            type="button"
            className="self-start text-xs text-muted-foreground hover:text-foreground"
            onClick={open}
          >
            {row.answer.drafted
              ? translate('listeningCopilot.edit', 'Task drafted · Edit scope')
              : translate('listeningCopilot.again', 'Skipped · Review again')}
          </button>
        ) : (
          <NativeChatBotNeedsYouCard
            item={{
              uid: id,
              intent: 'decision',
              question: translate('listeningCopilot.question', 'Prepare a follow-up task?')
            }}
            onOpen={open}
          />
        ))}
    </div>
  )
}
