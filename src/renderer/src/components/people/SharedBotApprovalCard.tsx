// Interactive owner-only approval/question card for Bots waiting inside People 1:1 DMs,
// Unified Groups, Private Mode, and the Right-Sidebar Home panel.
import { useState } from 'react'
import { Loader2, ShieldAlert } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { SecuritySurface } from '@/components/ui/security-surface'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { Bot } from '../../../../shared/bot-types'
import { botInitial } from '../../../../shared/bots/bot-avatar-fallback'
import type {
  SharedBotApprovalRespondInput,
  SharedBotApprovalRespondResult,
  SharedBotPendingApproval,
  SharedBotPendingApprovalOption
} from '../../../../shared/bots/shared-bot-pending-approvals'
import { botFaceSrc } from '../bots/bot-avatar-image'
import { BotAvatar, BotAvatarTile } from '../bots/BotAvatar'
import { SharedBotDisclosureCard } from './SharedBotDisclosureCard'
import { SharedBotNonOwnerApprovalCard } from './SharedBotNonOwnerApprovalCard'
import {
  respondToSharedBotApproval,
  useSharedBotPendingApprovals
} from './use-shared-bot-pending-approvals'

const FALLBACK_ALLOW_ID = '__allow__'
const FALLBACK_DENY_ID = '__deny__'
const EMPTY_BOTS: readonly Bot[] = []

function isAllowOption(option: SharedBotPendingApprovalOption): boolean {
  return option.kind === 'allow_once' || option.kind === 'allow_always'
}

function isDenyOption(option: SharedBotPendingApprovalOption): boolean {
  return option.kind === 'reject_once' || option.kind === 'reject_always'
}

function resolveOptionButtonVariant(
  option: SharedBotPendingApprovalOption,
  index: number,
  options: readonly SharedBotPendingApprovalOption[],
  kind: 'approval' | 'question'
): 'default' | 'secondary' | 'outline' {
  if (kind === 'question') {
    return index === 0 ? 'default' : 'secondary'
  }
  const firstAllowIndex = options.findIndex(isAllowOption)
  if (firstAllowIndex !== -1) {
    if (index === firstAllowIndex) {
      return 'default'
    }
    return isDenyOption(option) ? 'outline' : 'secondary'
  }
  if (isDenyOption(option)) {
    return 'outline'
  }
  return index === 0 ? 'default' : 'secondary'
}

export type SharedBotApprovalCardProps = {
  approval: SharedBotPendingApproval
  bot?: Bot | null
  compact?: boolean
  onRespond?: (input: SharedBotApprovalRespondInput) => Promise<SharedBotApprovalRespondResult>
}

export function SharedBotApprovalCard({
  approval,
  bot = null,
  compact = false,
  onRespond = respondToSharedBotApproval
}: SharedBotApprovalCardProps): React.JSX.Element {
  if (approval.kind === 'non_owner_request') {
    return (
      <SharedBotNonOwnerApprovalCard
        approval={approval}
        bot={bot}
        compact={compact}
        onRespond={onRespond}
      />
    )
  }
  if (approval.kind === 'discussion_disclosure') {
    return (
      <SharedBotDisclosureCard
        approval={approval}
        bot={bot}
        compact={compact}
        onRespond={onRespond}
      />
    )
  }
  return (
    <SharedBotToolApprovalCard
      approval={approval}
      bot={bot}
      compact={compact}
      onRespond={onRespond}
    />
  )
}

function SharedBotToolApprovalCard({
  approval,
  bot = null,
  compact = false,
  onRespond = respondToSharedBotApproval
}: SharedBotApprovalCardProps): React.JSX.Element {
  const t = useTranslate()
  const [submittingId, setSubmittingId] = useState<string | null>(null)
  const [replyText, setReplyText] = useState('')
  const [errorMessage, setErrorMessage] = useState<string | null>(null)

  const submitting = submittingId !== null
  const promptKind: 'approval' | 'question' = approval.kind === 'question' ? 'question' : 'approval'
  const options = approval.options ?? []
  const hasExplicitOptions = options.length > 0
  const showQuestionInput =
    approval.kind === 'question' && (Boolean(approval.freeTextQuestionId) || !hasExplicitOptions)

  const submit = async (
    actionKey: string,
    payload: Omit<SharedBotApprovalRespondInput, 'sessionId' | 'promptId'>
  ): Promise<void> => {
    if (submitting) {
      return
    }
    setSubmittingId(actionKey)
    setErrorMessage(null)
    try {
      const result = await onRespond({
        sessionId: approval.sessionId,
        promptId: approval.promptId,
        ...payload
      })
      if (!result.ok) {
        const message =
          result.error || t('people.chat.botApproval.failed', 'Could not send approval response.')
        setErrorMessage(message)
        toast.error(message)
      }
    } catch (error) {
      const message =
        error instanceof Error && error.message
          ? error.message
          : t('people.chat.botApproval.failed', 'Could not send approval response.')
      setErrorMessage(message)
      toast.error(message)
    } finally {
      setSubmittingId(null)
    }
  }

  const handleQuestionReply = (): void => {
    const trimmed = replyText.trim()
    if (!trimmed) {
      return
    }
    void submit('__text__', { textAnswer: trimmed })
  }

  const headerText =
    approval.kind === 'question'
      ? t('people.chat.botApproval.needsInput', '{{bot}} has a question', {
          bot: approval.botName
        })
      : t('people.chat.botApproval.needsApproval', '{{bot}} needs your approval', {
          bot: approval.botName
        })

  const showToolBadge =
    Boolean(approval.toolName) && approval.toolName!.toLowerCase() !== approval.title.toLowerCase()

  return (
    <SecuritySurface>
      <div
        role="region"
        aria-label={headerText}
        data-shared-bot-approval-card={approval.promptId}
        data-shared-bot-approval-session={approval.sessionId}
        className={cn(
          'flex flex-col gap-2 rounded-xl border border-border bg-card text-foreground shadow-xs',
          compact ? 'p-2.5' : 'px-3 py-2.5'
        )}
      >
        <div className="flex items-start gap-2">
          {bot ? (
            <BotAvatar bot={bot} className="mt-0.5 size-6 shrink-0" />
          ) : (
            <BotAvatarTile
              src={botFaceSrc(approval.botId)}
              fallback={botInitial(approval.botName)}
              className="mt-0.5 size-6 shrink-0 text-2xs"
            />
          )}
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 min-w-0">
              <ShieldAlert className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
              <span className="truncate text-[13px] font-semibold leading-snug text-foreground">
                {headerText}
              </span>
            </div>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
              <span className="text-xs font-medium text-foreground/90">{approval.title}</span>
              {showToolBadge ? (
                <span className="rounded-md bg-muted px-1.5 py-0.5 text-2xs font-medium text-muted-foreground">
                  {approval.toolName}
                </span>
              ) : null}
            </div>
          </div>
        </div>

        {approval.detail ? (
          <pre
            data-shared-bot-approval-detail=""
            className="scrollbar-sleek m-0 max-h-28 overflow-y-auto rounded-md bg-muted/60 px-2.5 py-1.5 font-mono text-xs leading-relaxed break-all whitespace-pre-wrap text-foreground/90"
          >
            {approval.detail}
          </pre>
        ) : null}

        {showQuestionInput ? (
          <div className="flex items-center gap-1.5">
            <input
              type="text"
              value={replyText}
              disabled={submitting}
              placeholder={
                approval.freeTextPlaceholder ||
                t('people.chat.botApproval.replyPlaceholder', 'Type your reply…')
              }
              onChange={(event) => setReplyText(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault()
                  handleQuestionReply()
                }
              }}
              className="h-7 min-w-0 flex-1 rounded-md border border-border bg-input px-2 text-xs text-foreground placeholder:text-muted-foreground outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-50"
            />
            <Button
              type="button"
              size="xs"
              variant="default"
              disabled={submitting || !replyText.trim()}
              onClick={handleQuestionReply}
            >
              {submittingId === '__text__' ? (
                <>
                  <Loader2 className="size-3 animate-spin" aria-hidden />
                  {t('people.chat.botApproval.sending', 'Sending…')}
                </>
              ) : (
                t('people.chat.botApproval.reply', 'Reply')
              )}
            </Button>
          </div>
        ) : null}

        {hasExplicitOptions ? (
          <div className="flex flex-wrap items-center gap-1.5">
            {options.map((option, index) => {
              const variant = resolveOptionButtonVariant(option, index, options, promptKind)
              const active = submittingId === option.id
              const busyLabel = isDenyOption(option)
                ? t('people.chat.botApproval.denying', 'Denying…')
                : approval.kind === 'question'
                  ? t('people.chat.botApproval.sending', 'Sending…')
                  : t('people.chat.botApproval.approving', 'Approving…')
              return (
                <Button
                  key={option.id}
                  type="button"
                  size="xs"
                  variant={variant}
                  disabled={submitting}
                  data-shared-bot-approval-option={option.id}
                  onClick={() => void submit(option.id, { optionId: option.id })}
                >
                  {active ? (
                    <>
                      <Loader2 className="size-3 animate-spin" aria-hidden />
                      {busyLabel}
                    </>
                  ) : (
                    option.label
                  )}
                </Button>
              )
            })}
          </div>
        ) : approval.kind === 'approval' ? (
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              type="button"
              size="xs"
              variant="default"
              disabled={submitting}
              data-shared-bot-approval-approve=""
              onClick={() => void submit(FALLBACK_ALLOW_ID, { optionId: FALLBACK_ALLOW_ID })}
            >
              {submittingId === FALLBACK_ALLOW_ID ? (
                <>
                  <Loader2 className="size-3 animate-spin" aria-hidden />
                  {t('people.chat.botApproval.approving', 'Approving…')}
                </>
              ) : (
                t('people.chat.botApproval.approve', 'Approve')
              )}
            </Button>
            <Button
              type="button"
              size="xs"
              variant="outline"
              disabled={submitting}
              data-shared-bot-approval-deny=""
              onClick={() => void submit(FALLBACK_DENY_ID, { optionId: FALLBACK_DENY_ID })}
            >
              {submittingId === FALLBACK_DENY_ID ? (
                <>
                  <Loader2 className="size-3 animate-spin" aria-hidden />
                  {t('people.chat.botApproval.denying', 'Denying…')}
                </>
              ) : (
                t('people.chat.botApproval.deny', 'Deny')
              )}
            </Button>
          </div>
        ) : null}

        {errorMessage ? (
          <div role="alert" className="text-2xs text-destructive">
            {errorMessage}
          </div>
        ) : null}
      </div>
    </SecuritySurface>
  )
}

export function SharedBotApprovalStack({
  conversationId,
  bots = EMPTY_BOTS,
  compact = false,
  className
}: {
  conversationId: string | readonly (string | null | undefined)[] | null | undefined
  bots?: readonly Bot[]
  compact?: boolean
  className?: string
}): React.JSX.Element | null {
  const { approvals, respond } = useSharedBotPendingApprovals(conversationId)
  if (approvals.length === 0) {
    return null
  }
  return (
    <div
      data-shared-bot-approval-stack=""
      className={cn('flex flex-col gap-2', !compact && 'mb-2', className)}
    >
      {approvals.map((approval) => (
        <SharedBotApprovalCard
          key={`${approval.sessionId}:${approval.promptId}`}
          approval={approval}
          bot={bots.find((candidate) => candidate.id === approval.botId) ?? null}
          compact={compact}
          onRespond={respond}
        />
      ))}
    </div>
  )
}
