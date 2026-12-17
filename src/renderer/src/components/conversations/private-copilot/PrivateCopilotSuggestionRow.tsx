// Single owner-only private suggestion row with evidence, clickable source link,
// Draft-to-composer helper, Save task, Dismiss, and inline unified Delegate confirmation.
import { useState } from 'react'
import { BookmarkPlus, ChevronDown, CornerUpLeft, PenLine, Send, X } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type { Bot } from '../../../../../shared/bot-types'
import type { ClientMessageId } from '../../../../../shared/conversations/chat-view'
import type { AccountId } from '../../../../../shared/conversations/people'
import type { PrivateCopilotSuggestion } from '../../../../../shared/conversations/private-copilot'
import { BotAvatar } from '../../bots/BotAvatar'
import { botAgentLabel } from '../../bots/bot-presentation'
import {
  canDelegateTask,
  delegatePrivateConversationTask
} from '../../bots/tasks/reviewed-task'

export function PrivateCopilotSuggestionRow({
  accountId,
  suggestion,
  localBots,
  preferredBotId,
  onJumpToMessage,
  onDraftReply,
  onSaveTask,
  onDismiss,
  onDelegated
}: {
  accountId: AccountId
  suggestion: PrivateCopilotSuggestion
  localBots: readonly Bot[]
  preferredBotId: string | null
  onJumpToMessage?: (clientId: ClientMessageId) => void
  onDraftReply?: (draftText: string) => void
  onSaveTask: (suggestion: PrivateCopilotSuggestion) => Promise<void>
  onDismiss: (suggestionId: string) => Promise<void>
  onDelegated?: (suggestion: PrivateCopilotSuggestion, target: Bot, scope: string) => Promise<void>
}): React.JSX.Element {
  const t = useTranslate()
  const targets = localBots.filter(canDelegateTask)
  const [reviewOpen, setReviewOpen] = useState(false)
  const [scope, setScope] = useState(suggestion.suggestedScope)
  const [targetId, setTargetId] = useState(
    () => targets.find((bot) => bot.id === preferredBotId)?.id ?? targets[0]?.id ?? ''
  )
  const [busy, setBusy] = useState<'save' | 'delegate' | 'dismiss' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const target = targets.find((bot) => bot.id === targetId) ?? targets[0]

  const handleConfirmDelegate = async (): Promise<void> => {
    if (!target || !scope.trim() || busy) {
      return
    }
    setBusy('delegate')
    setError(null)
    try {
      await (onDelegated
        ? onDelegated(suggestion, target, scope.trim())
        : delegatePrivateConversationTask({
            accountId,
            conversationId: suggestion.conversationId,
            suggestionId: suggestion.id,
            target,
            scope: scope.trim()
          }))
      setReviewOpen(false)
    } catch (err) {
      const message =
        err instanceof Error && err.message.trim()
          ? err.message
          : t(
              'privateCopilot.delegateFailed',
              'Could not delegate task. Check that a signed-in provider is available.'
            )
      setError(message)
      toast.error(message)
    } finally {
      setBusy(null)
    }
  }

  const handleSave = async (): Promise<void> => {
    if (busy) {
      return
    }
    setBusy('save')
    setError(null)
    try {
      await onSaveTask(suggestion)
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not save private task.'
      setError(message)
      toast.error(message)
    } finally {
      setBusy(null)
    }
  }

  const handleDismiss = async (): Promise<void> => {
    if (busy) {
      return
    }
    setBusy('dismiss')
    try {
      await onDismiss(suggestion.id)
    } finally {
      setBusy(null)
    }
  }

  return (
    <div
      data-private-copilot-suggestion={suggestion.id}
      className="flex flex-col gap-1.5 py-2 first:pt-1 last:pb-1"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <p className="text-[13px] leading-snug font-medium text-foreground">
            {suggestion.title}
          </p>
          <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
            {suggestion.evidence || suggestion.summary}
          </p>
        </div>
        <Button
          type="button"
          variant="ghost-muted"
          size="icon-xs"
          disabled={busy !== null}
          aria-label={t('privateCopilot.dismiss', 'Dismiss suggestion')}
          data-private-copilot-dismiss={suggestion.id}
          onClick={() => void handleDismiss()}
        >
          <X className="size-3.5" />
        </Button>
      </div>

      <button
        type="button"
        data-private-copilot-source-link={suggestion.id}
        data-source-url={suggestion.sourceLink}
        onClick={() => onJumpToMessage?.(suggestion.sourceClientId)}
        className="inline-flex max-w-full cursor-pointer items-center gap-1 self-start rounded px-1 py-0.5 text-left text-2xs text-muted-foreground transition-colors hover:bg-muted/70 hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
      >
        <CornerUpLeft className="size-3 shrink-0" aria-hidden />
        <span className="truncate">
          {t('privateCopilot.sourceLink', 'From {{sender}}: "{{excerpt}}"', {
            sender: suggestion.sourceSenderName,
            excerpt: suggestion.sourceExcerpt
          })}
        </span>
      </button>

      {reviewOpen ? (
        <div
          data-private-copilot-delegate-review={suggestion.id}
          className="mt-1 flex flex-col gap-2 rounded-lg bg-background/80 p-2.5 ring-1 ring-border/45"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="flex min-w-0 items-center gap-1.5 text-2xs font-medium text-muted-foreground">
              {t('privateCopilot.delegateTo', 'Delegate to')}
              <span className="relative inline-flex min-w-0 items-center gap-1.5 rounded-md bg-muted/60 px-2 py-0.5 text-xs font-medium text-foreground hover:bg-muted">
                {target ? <BotAvatar bot={target} className="size-3.5" /> : null}
                <span className="truncate">
                  {target?.name ?? t('privateCopilot.noEligibleBot', 'No local Bot available')}
                </span>
                <ChevronDown className="size-3 shrink-0 text-muted-foreground" />
                <select
                  aria-label={t('privateCopilot.delegateBotPicker', 'Target Bot')}
                  className="absolute inset-0 size-full cursor-pointer opacity-0"
                  disabled={busy !== null || targets.length === 0}
                  value={target?.id ?? ''}
                  onChange={(e) => setTargetId(e.target.value)}
                >
                  {targets.map((bot) => (
                    <option key={bot.id} value={bot.id}>
                      {bot.name} · {botAgentLabel(bot.agent)}
                    </option>
                  ))}
                </select>
              </span>
            </label>
            <span className="text-2xs text-muted-foreground">
              {t('privateCopilot.delegateNote', 'Starts a private sub-thread. Never posts here.')}
            </span>
          </div>
          <textarea
            aria-label={t('privateCopilot.delegateScope', 'Confirmed task scope')}
            className="min-h-16 w-full resize-none rounded-md border border-border/50 bg-background px-2.5 py-1.5 text-xs leading-relaxed text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
            maxLength={1200}
            disabled={busy !== null}
            value={scope}
            onChange={(e) => setScope(e.target.value)}
          />
          {error ? (
            <p role="alert" className="text-2xs text-destructive">
              {error}
            </p>
          ) : null}
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              type="button"
              size="xs"
              data-private-copilot-confirm-delegate={suggestion.id}
              disabled={busy !== null || !target || !scope.trim()}
              onClick={() => void handleConfirmDelegate()}
            >
              {busy === 'delegate'
                ? t('privateCopilot.delegating', 'Delegating…')
                : t('privateCopilot.confirmDelegate', 'Confirm delegate')}
            </Button>
            <Button
              type="button"
              size="xs"
              variant="ghost"
              disabled={busy !== null}
              onClick={() => {
                setReviewOpen(false)
                setError(null)
              }}
            >
              {t('common.cancel', 'Cancel')}
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
          <Button
            type="button"
            size="xs-compact"
            variant="secondary"
            data-private-copilot-delegate={suggestion.id}
            disabled={busy !== null || targets.length === 0}
            onClick={() => setReviewOpen(true)}
          >
            <Send className="size-3" aria-hidden />
            {t('privateCopilot.delegate', 'Delegate')}
          </Button>
          <Button
            type="button"
            size="xs-compact"
            variant="ghost"
            data-private-copilot-save={suggestion.id}
            disabled={busy !== null}
            onClick={() => void handleSave()}
          >
            <BookmarkPlus className="size-3" aria-hidden />
            {busy === 'save'
              ? t('privateCopilot.saving', 'Saving…')
              : t('privateCopilot.saveTask', 'Save task')}
          </Button>
          {suggestion.draftReply && onDraftReply ? (
            <Button
              type="button"
              size="xs-compact"
              variant="ghost"
              data-private-copilot-draft={suggestion.id}
              disabled={busy !== null}
              onClick={() => onDraftReply(suggestion.draftReply ?? '')}
            >
              <PenLine className="size-3" aria-hidden />
              {t('privateCopilot.draftReply', 'Draft reply')}
            </Button>
          ) : null}
        </div>
      )}
    </div>
  )
}
