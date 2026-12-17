import { translate } from '@/i18n/i18n'
import type { RefObject } from 'react'
import { create } from 'zustand'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import type { Bot } from '../../../../shared/bot-types'
import { ChevronDown } from 'lucide-react'
import { useBots } from '@/lib/bot-catalog'
import { canDelegateTask, delegateReviewedTask, taskMessage } from '../bots/tasks/reviewed-task'
import { BotAvatar } from '../bots/BotAvatar'
import { botAgentLabel } from '../bots/bot-presentation'
import type { NativeChatComposerHandle } from '../native-chat/composer/native-chat-composer-types'
import {
  reviewable,
  useListening,
  updateListeningThread,
  type ListeningRow
} from './listening-store'

export type Chat = {
  id: string
  composer: RefObject<NativeChatComposerHandle | null>
}
type Review = Chat & { rowId: string; scope: string; targetId?: string }
export const useReview = create<{ open: Review | null }>(() => ({ open: null }))
useListening.subscribe(({ threads }) => {
  const review = useReview.getState().open
  const current = review && threads[review.id]
  const row = current && current.rows.find((item) => item.message.id === review?.rowId)
  if (review && (!current || !row || !reviewable(current.rows, row, current.withdrawn))) {
    const next = current?.rows.findLast((item) => item.intentId && item.intentId === row?.intentId)
    // Follow an unsubmitted revision while preserving any scope the owner typed.
    if (
      row &&
      !row.answer?.delegation &&
      next?.tip.task &&
      next !== row &&
      current &&
      reviewable(current.rows, next, current.withdrawn)
    ) {
      const edited = review.scope !== (row.answer?.scope ?? row.tip.task)
      useReview.setState({
        open: { ...review, rowId: next.message.id, scope: edited ? review.scope : next.tip.task }
      })
    } else {
      useReview.setState({ open: null })
    }
  }
})
export function insert(chat: Chat, text: string): (() => boolean) | undefined {
  const input = chat.composer.current
  const undo = input?.appendReversible?.(text)
  if (!undo) {
    toast.info(translate('listeningCopilot.retry', 'Try again when the composer is ready.'))
  } else {
    input?.focus({ caretAtEnd: true, glow: true })
  }
  return undo
}

export function offerUndo(undo: () => boolean, onUndo?: () => void): void {
  toast.success(translate('listeningCopilot.added', 'Added to draft'), {
    action: {
      label: translate('listeningCopilot.undo', 'Undo'),
      onClick: () => {
        if (undo()) {
          onUndo?.()
        } else {
          toast.info(translate('listeningCopilot.kept', 'The draft changed. Your edits were kept.'))
        }
      }
    }
  })
}

function answer(id: string, rowId: string, answer: ListeningRow['answer']): void {
  updateListeningThread(id, (thread) => ({
    ...thread,
    rows: thread.rows.map((row) => (row.message.id === rowId ? { ...row, answer } : row))
  }))
}

async function delegate(review: Review, target: Bot, inline?: ListeningRow): Promise<void> {
  const { id, rowId, scope } = review
  const thread = useListening.getState().threads[id]
  const row = thread?.rows.find((item) => item.message.id === rowId)
  if (
    !row?.tip?.task ||
    !reviewable(thread.rows, row, thread.withdrawn) ||
    row.answer?.delegation ||
    !scope.trim() ||
    (inline ? row !== inline : useReview.getState().open !== review) ||
    thread.rows.some(
      (other) =>
        other.intentId && other.intentId === row.intentId && other.answer?.delegation === 'pending'
    )
  ) {
    return
  }
  const previous = row.answer
  answer(id, rowId, { scope, drafted: false, delegation: 'pending' })
  try {
    const { item } = await delegateReviewedTask({
      ownerSessionId: id,
      intentId: row.intentId ?? row.message.id,
      reviewedScopeVersion: row.version ?? 1,
      target,
      scope,
      activeModel: thread.session.ai
    })
    answer(id, rowId, {
      scope,
      drafted: false,
      delegation: { bot: target, sessionId: item.chat.id, uid: item.uid }
    })
    if (useReview.getState().open === review) {
      useReview.setState({ open: null })
    }
  } catch {
    answer(id, rowId, previous)
    toast.error(
      translate(
        'listeningCopilot.delegateFailed',
        'Could not start the follow-up. Check that a provider is signed in and available, then try again.'
      )
    )
  }
}

export function ListeningReview({
  bot,
  inline
}: {
  bot: Bot
  inline?: { chat: Chat; row: ListeningRow }
}): React.JSX.Element | null {
  const panel = useReview((s) => s.open)
  const review: Review | null = inline
    ? {
        ...inline.chat,
        rowId: inline.row.message.id,
        targetId: inline.row.reviewDraft?.targetId,
        scope: inline.row.reviewDraft?.scope ?? inline.row.tip.task ?? ''
      }
    : panel
  const bots = useBots(!!review)
  const thread = useListening((s) => (review ? s.threads[review.id] : undefined))
  const row = thread?.rows.find((item) => item.message.id === review?.rowId)
  if (
    !review ||
    !thread ||
    thread.session.bot.id !== bot.id ||
    bot.hostId !== 'local' ||
    !row?.tip?.task
  ) {
    return null
  }
  const { scope } = review
  const targets = [bot, ...bots.filter((b) => b.id !== bot.id)].filter(canDelegateTask)
  const target = targets.find((b) => b.id === (review.targetId ?? bot.id))
  const sending =
    !!row.answer?.delegation ||
    thread.rows.some(
      (other) =>
        other.intentId && other.intentId === row.intentId && other.answer?.delegation === 'pending'
    )
  const change = (patch: { scope?: string; targetId?: string }): void => {
    if (!inline) {
      useReview.setState({ open: { ...review, ...patch } })
      return
    }
    updateListeningThread(review.id, (current) => ({
      ...current,
      rows: current.rows.map((item) =>
        item === row ? { ...item, reviewDraft: { ...item.reviewDraft, ...patch } } : item
      )
    }))
  }
  const finish = (drafted: boolean): void => {
    if (drafted) {
      const undo = insert(review, taskMessage(scope))
      if (!undo) {
        return
      }
      const previous = row.answer
      offerUndo(undo, () => {
        const row = useListening
          .getState()
          .threads[review.id]?.rows.find((item) => item.message.id === review.rowId)
        if (row?.answer?.drafted && row.answer.scope === scope) {
          answer(review.id, review.rowId, previous)
        }
      })
    }
    answer(review.id, review.rowId, { scope, drafted })
    if (!inline) {
      useReview.setState({ open: null })
    }
  }
  return (
    <section
      className={
        inline
          ? 'mt-1 flex min-w-0 flex-col gap-2 rounded-xl border border-border/70 bg-muted/30 p-3 text-sm'
          : 'mx-1 flex flex-col gap-2.5 text-sm'
      }
    >
      <label className="flex min-w-0 items-center gap-2 text-xs font-medium">
        {translate('listeningCopilot.taskLabel', 'Task')}
        <span className="relative inline-flex min-w-0 items-center gap-1.5 rounded-md border border-border/60 px-2 py-1 hover:bg-muted focus-within:ring-1 focus-within:ring-ring">
          {target && <BotAvatar bot={target} className="size-4" />}
          <span className="truncate">
            {target?.name ?? translate('listeningCopilot.pickBot', 'Choose a Bot')}
          </span>
          <ChevronDown className="size-3 shrink-0 text-muted-foreground" />
          <select
            aria-label={translate('listeningCopilot.taskBot', 'Task Bot')}
            className="absolute inset-0 size-full cursor-pointer opacity-0"
            disabled={sending}
            value={target?.id ?? ''}
            onChange={(e) => change({ targetId: e.target.value })}
          >
            {!target && (
              <option disabled value="">
                {translate('listeningCopilot.pickBot', 'Choose a Bot')}
              </option>
            )}
            {targets.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name} · {botAgentLabel(b.agent)}
              </option>
            ))}
          </select>
        </span>
      </label>
      <label className="flex flex-col gap-2">
        <span className="text-xs font-medium text-muted-foreground">
          {row.amendment
            ? translate('listeningCopilot.amendment', 'Review amendment')
            : translate('listeningCopilot.scope', 'Follow-up scope')}
        </span>
        <textarea
          rows={inline ? 3 : 5}
          className="w-full resize-y rounded-lg border border-border/60 bg-background p-2.5 text-sm leading-relaxed focus-visible:outline-ring"
          value={scope}
          maxLength={1200}
          disabled={sending}
          onChange={(e) => change({ scope: e.target.value })}
        />
      </label>
      <p className="text-xs text-muted-foreground">
        {translate(
          'listeningCopilot.private',
          'Delegate starts a new Bot chat and returns the result here. Draft task adds the scope to this chat’s draft.'
        )}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          size="xs"
          disabled={sending || !target || !scope.trim()}
          onClick={() => target && void delegate(review, target, inline?.row)}
        >
          {sending
            ? translate('listeningCopilot.sending', 'Delegating…')
            : translate('listeningCopilot.delegate', 'Delegate')}
        </Button>
        <Button
          type="button"
          size="xs"
          variant="outline"
          disabled={sending || !scope.trim()}
          onClick={() => finish(true)}
        >
          {translate('listeningCopilot.task', 'Draft task')}
        </Button>
        <Button
          type="button"
          size="xs"
          variant="ghost"
          disabled={sending}
          onClick={() => finish(false)}
        >
          {translate('listeningCopilot.skip', 'Skip')}
        </Button>
      </div>
    </section>
  )
}
