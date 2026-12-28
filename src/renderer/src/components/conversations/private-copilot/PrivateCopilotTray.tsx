// Floating, draggable owner-only Your Copilot popover anchored top-right below the chat header.
// Strictly separate from Audio Listening UI; never posts automatically or shifts the chat layout.
import { useState } from 'react'
import { Lock, Pause, Play, Power, X } from 'lucide-react'
import { CopilotBotIcon } from '@/components/icons/CopilotBotIcon'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { Bot } from '../../../../../shared/bot-types'
import type { ClientMessageId, ConversationId } from '../../../../../shared/conversations/chat-view'
import type { AccountId } from '../../../../../shared/conversations/people'
import type {
  PrivateCopilotConversationSnapshot,
  PrivateCopilotSuggestion
} from '../../../../../shared/conversations/private-copilot'
import { PrivateCopilotMultiControls } from './PrivateCopilotMultiControls'
import { PrivateCopilotSuggestionRow } from './PrivateCopilotSuggestionRow'
import { PrivateCopilotTaskRow } from './PrivateCopilotTaskRow'
import { useFloatingPopupDrag } from './use-floating-popup-drag'

export type PrivateCopilotTrayActionOverrides = {
  onSetConfig?: (patch: { enabled?: boolean; paused?: boolean }) => Promise<void>
  onDismiss?: (suggestionId: string) => Promise<void>
  onDismissAll?: () => Promise<void>
  onSaveTask?: (suggestion: PrivateCopilotSuggestion) => Promise<void>
  onDelegated?: (suggestion: PrivateCopilotSuggestion, target: Bot, scope: string) => Promise<void>
  onCancelTask?: (taskId: string) => Promise<void>
}

export function PrivateCopilotTray({
  accountId,
  conversationId,
  snapshot,
  localBots,
  open,
  initialShowAll = false,
  onCollapse,
  onEnabled,
  onClose,
  onJumpToMessage,
  onDraftReply,
  onOpenDelegatedThread,
  actions
}: {
  accountId: AccountId
  conversationId: ConversationId
  snapshot: PrivateCopilotConversationSnapshot | null
  localBots: readonly Bot[]
  open: boolean
  initialShowAll?: boolean
  onCollapse?: () => void
  onEnabled?: () => void
  onClose?: () => void
  onJumpToMessage?: (clientId: ClientMessageId) => void
  onDraftReply?: (draftText: string) => void
  onOpenDelegatedThread?: (botId: string, sessionId: string) => void
  actions?: PrivateCopilotTrayActionOverrides
}): React.JSX.Element | null {
  const t = useTranslate()
  const [focus, setFocus] = useState<{ id: string | null; index: number }>({ id: null, index: 0 })
  const [showAll, setShowAll] = useState(initialShowAll)
  const [dismissingAll, setDismissingAll] = useState(false)
  const dismissPopup = onCollapse ?? onClose
  const { popupRef, offset, dragging, dragHeaderProps } = useFloatingPopupDrag({
    open,
    onEscape: dismissPopup
  })

  if (!open) {
    return null
  }

  const enabled = snapshot?.config.enabled ?? false
  const paused = snapshot?.config.paused ?? false
  const pendingSuggestions = (snapshot?.suggestions ?? []).filter(
    (entry) => entry.status === 'pending'
  )
  const visibleTasks = (snapshot?.tasks ?? []).filter((task) => task.status !== 'canceled')
  const hasMultipleSuggestions = pendingSuggestions.length > 1
  const expanded = showAll && hasMultipleSuggestions
  const matchedIndex = focus.id
    ? pendingSuggestions.findIndex((entry) => entry.id === focus.id)
    : -1
  const focusedIndex =
    pendingSuggestions.length === 0
      ? 0
      : matchedIndex !== -1
        ? matchedIndex
        : Math.min(Math.max(focus.index, 0), pendingSuggestions.length - 1)
  const displayedSuggestions =
    pendingSuggestions.length === 0
      ? []
      : expanded
        ? pendingSuggestions
        : [pendingSuggestions[focusedIndex]!]
  const constrainScroll = expanded || visibleTasks.length > 1

  const stepFocus = (delta: -1 | 1): void => {
    if (pendingSuggestions.length <= 1) {
      return
    }
    const nextIndex = (focusedIndex + delta + pendingSuggestions.length) % pendingSuggestions.length
    const nextEntry = pendingSuggestions[nextIndex]
    setFocus({ id: nextEntry ? nextEntry.id : null, index: nextIndex })
  }

  const updateConfig = async (patch: { enabled?: boolean; paused?: boolean }): Promise<void> => {
    if (actions?.onSetConfig) {
      await actions.onSetConfig(patch)
    } else {
      const res = await window.api?.chat?.privateCopilotSetConfig({
        expectedAccountId: accountId,
        conversationId,
        ...patch
      })
      if (res && !res.ok) {
        toast.error(res.error)
        return
      }
    }
    if (patch.enabled === true) {
      onEnabled?.()
    }
  }

  const handleDismiss = async (suggestionId: string): Promise<void> => {
    if (actions?.onDismiss) {
      await actions.onDismiss(suggestionId)
      return
    }
    const res = await window.api?.chat?.privateCopilotDismissSuggestion({
      expectedAccountId: accountId,
      conversationId,
      suggestionId
    })
    if (res && !res.ok) {
      toast.error(res.error)
    }
  }

  const handleDismissAll = async (): Promise<void> => {
    if (dismissingAll) {
      return
    }
    setDismissingAll(true)
    try {
      if (actions?.onDismissAll) {
        await actions.onDismissAll()
      } else {
        const res = await window.api?.chat?.privateCopilotDismissAllSuggestions({
          expectedAccountId: accountId,
          conversationId
        })
        if (res && !res.ok) {
          toast.error(res.error)
          return
        }
      }
      setShowAll(false)
      setFocus({ id: null, index: 0 })
    } finally {
      setDismissingAll(false)
    }
  }

  const handleSaveTask = async (suggestion: PrivateCopilotSuggestion): Promise<void> => {
    if (actions?.onSaveTask) {
      await actions.onSaveTask(suggestion)
      return
    }
    const res = await window.api?.chat?.privateCopilotSaveTask({
      expectedAccountId: accountId,
      conversationId,
      suggestionId: suggestion.id
    })
    if (res && !res.ok) {
      throw new Error(res.error)
    }
    toast.success(t('privateCopilot.savedToast', 'Saved privately to your tasks'))
  }

  const handleCancelTask = async (taskId: string): Promise<void> => {
    if (actions?.onCancelTask) {
      await actions.onCancelTask(taskId)
      return
    }
    const res = await window.api?.chat?.privateCopilotCancelTask({
      expectedAccountId: accountId,
      conversationId,
      taskId
    })
    if (res && !res.ok) {
      toast.error(res.error)
    }
  }

  const limitLabel =
    snapshot?.limitState === 'daily_limited'
      ? t('privateCopilot.limit.daily', 'Daily limit reached')
      : snapshot?.limitState === 'rate_limited'
        ? t('privateCopilot.limit.rate', 'Cooling down')
        : null

  return (
    <section
      ref={popupRef}
      role="dialog"
      aria-modal="false"
      aria-label={t('privateCopilot.regionLabel', 'Your Copilot')}
      data-private-copilot-tray=""
      data-private-copilot-floating="true"
      data-pane-side="end"
      data-dragging={dragging ? 'true' : 'false'}
      style={
        offset.x !== 0 || offset.y !== 0
          ? { transform: `translate3d(${offset.x}px, ${offset.y}px, 0)` }
          : undefined
      }
      className="absolute top-11 right-4 z-30 flex max-h-[calc(100%-4.5rem)] w-[min(420px,calc(100%-2rem))] flex-col rounded-xl border border-border/50 bg-popover/95 px-3 py-2 text-popover-foreground shadow-lg backdrop-blur-md"
    >
      <div
        {...dragHeaderProps}
        data-private-copilot-drag-handle=""
        className={cn(
          'flex flex-wrap items-center justify-between gap-2 pb-1.5 select-none',
          dragging ? 'cursor-grabbing' : 'cursor-grab'
        )}
      >
        <div
          title={t('privateCopilot.onlyYou', 'Only visible to you · Never posts to chat')}
          data-private-copilot-title=""
          className="flex min-w-0 items-center gap-1.5 text-xs"
        >
          <Lock className="size-3 shrink-0 text-muted-foreground" aria-hidden />
          <span className="font-medium text-foreground">
            {t('privateCopilot.title', 'Your Copilot')}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {enabled ? (
            <>
              <span
                data-private-copilot-status=""
                className="rounded-full bg-muted/70 px-2 py-0.5 text-2xs text-muted-foreground"
              >
                {limitLabel ??
                  (paused
                    ? t('privateCopilot.status.paused', 'Paused')
                    : snapshot?.activeEvaluations
                      ? t('privateCopilot.status.checking', 'Checking…')
                      : t('privateCopilot.status.watching', 'Watching'))}
              </span>
              <Button
                type="button"
                variant="ghost-muted"
                size="xs-compact"
                data-private-copilot-pause=""
                onClick={() => void updateConfig({ paused: !paused })}
              >
                {paused ? (
                  <>
                    <Play className="size-3" aria-hidden />
                    {t('privateCopilot.resume', 'Resume')}
                  </>
                ) : (
                  <>
                    <Pause className="size-3" aria-hidden />
                    {t('privateCopilot.pause', 'Pause')}
                  </>
                )}
              </Button>
              <Button
                type="button"
                variant="ghost-muted"
                size="xs-compact"
                data-private-copilot-disable=""
                onClick={() => {
                  void updateConfig({ enabled: false })
                  onClose?.()
                }}
              >
                <Power className="size-3" aria-hidden />
                {t('privateCopilot.turnOff', 'Turn off')}
              </Button>
            </>
          ) : null}
          {dismissPopup ? (
            <Button
              type="button"
              variant="ghost-muted"
              size="icon-xs"
              aria-label={t('privateCopilot.collapse', 'Collapse Your Copilot')}
              data-private-copilot-collapse=""
              onClick={dismissPopup}
            >
              <X className="size-3.5" aria-hidden />
            </Button>
          ) : null}
        </div>
      </div>

      {!enabled ? (
        <div
          data-private-copilot-opt-in=""
          className="flex flex-wrap items-center justify-between gap-2 border-t border-border/35 pt-2"
        >
          <p className="min-w-0 flex-1 text-xs leading-relaxed text-muted-foreground">
            {t(
              'privateCopilot.optInCopy',
              'Opt in to surface private follow-ups from this chat without @mentioning a Bot. Nothing is shared with other members.'
            )}
          </p>
          <Button
            type="button"
            size="xs"
            data-private-copilot-enable=""
            onClick={() => void updateConfig({ enabled: true, paused: false })}
            className="shrink-0"
          >
            <CopilotBotIcon className="size-3" aria-hidden />
            {t('privateCopilot.enable', 'Enable for this chat')}
          </Button>
        </div>
      ) : (
        <>
          {hasMultipleSuggestions ? (
            <PrivateCopilotMultiControls
              focusedIndex={focusedIndex}
              totalCount={pendingSuggestions.length}
              expanded={expanded}
              dismissingAll={dismissingAll}
              onPrev={() => stepFocus(-1)}
              onNext={() => stepFocus(1)}
              onToggleExpanded={() => setShowAll((prev) => !prev)}
              onDismissAll={() => void handleDismissAll()}
            />
          ) : null}

          <div
            data-private-copilot-scroll-body=""
            data-scrollable={constrainScroll ? 'true' : 'false'}
            className={cn(constrainScroll && 'scrollbar-sleek max-h-72 overflow-y-auto pr-1')}
          >
            {displayedSuggestions.length > 0 ? (
              <div className="divide-y divide-border/35 border-t border-border/35">
                {displayedSuggestions.map((suggestion) => (
                  <PrivateCopilotSuggestionRow
                    key={suggestion.id}
                    accountId={accountId}
                    suggestion={suggestion}
                    localBots={localBots}
                    preferredBotId={snapshot?.config.preferredBotId ?? null}
                    onJumpToMessage={onJumpToMessage}
                    onDraftReply={onDraftReply}
                    onSaveTask={handleSaveTask}
                    onDismiss={handleDismiss}
                    onDelegated={actions?.onDelegated}
                  />
                ))}
              </div>
            ) : visibleTasks.length === 0 ? (
              <p className="border-t border-border/35 pt-2 text-xs text-muted-foreground">
                {paused
                  ? t(
                      'privateCopilot.emptyPaused',
                      'Private watching is paused. Resume anytime to check new messages.'
                    )
                  : t(
                      'privateCopilot.emptyWatching',
                      'Watching new messages privately. Actionable follow-ups will appear here.'
                    )}
              </p>
            ) : null}

            {visibleTasks.length > 0 ? (
              <div
                data-private-copilot-tasks=""
                className="divide-y divide-border/30 border-t border-border/35 pt-1"
              >
                {visibleTasks.map((task) => (
                  <PrivateCopilotTaskRow
                    key={task.id}
                    task={task}
                    onJumpToMessage={onJumpToMessage}
                    onOpenDelegatedThread={onOpenDelegatedThread}
                    onCancelTask={handleCancelTask}
                  />
                ))}
              </div>
            ) : null}
          </div>
        </>
      )}
    </section>
  )
}
