// Owner-only pre-execution approval card for external (non-owner) Bot requests & handoffs.
// Private guidance typed here stays strictly between owner and Bot, never exposed to peers.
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
  SharedBotNonOwnerDecision,
  SharedBotPendingApproval
} from '../../../../shared/bots/shared-bot-pending-approvals'
import { botFaceSrc } from '../bots/bot-avatar-image'
import { BotAvatar, BotAvatarTile } from '../bots/BotAvatar'

export function SharedBotNonOwnerApprovalCard({
  approval,
  bot = null,
  compact = false,
  onRespond
}: {
  approval: SharedBotPendingApproval
  bot?: Bot | null
  compact?: boolean
  onRespond: (input: SharedBotApprovalRespondInput) => Promise<SharedBotApprovalRespondResult>
}): React.JSX.Element {
  const t = useTranslate()
  const [submittingDecision, setSubmittingDecision] = useState<SharedBotNonOwnerDecision | null>(
    null
  )
  const [guidance, setGuidance] = useState('')
  const [errorMessage, setErrorMessage] = useState<string | null>(null)

  const submitting = submittingDecision !== null
  const requesterName =
    approval.requesterDisplayName?.trim() ||
    approval.requesterAccountId?.trim() ||
    t('people.chat.botApproval.externalRequester', 'External requester')
  const subtitle = approval.fromBotName?.trim()
    ? t('people.chat.botApproval.handoffFrom', "Handoff from {{requester}}'s {{fromBot}}", {
        requester: requesterName,
        fromBot: approval.fromBotName.trim()
      })
    : t('people.chat.botApproval.requestFrom', 'Request from {{requester}}', {
        requester: requesterName
      })
  const requestPreview = approval.requestText?.trim() || approval.detail?.trim() || ''

  const submitDecision = async (decision: SharedBotNonOwnerDecision): Promise<void> => {
    if (submitting) {
      return
    }
    setSubmittingDecision(decision)
    setErrorMessage(null)
    const trimmedGuidance = decision === 'deny' ? undefined : guidance.trim() || undefined
    try {
      const result = await onRespond({
        sessionId: approval.sessionId,
        promptId: approval.promptId,
        decision,
        ...(trimmedGuidance ? { guidance: trimmedGuidance } : {})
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
      setSubmittingDecision(null)
    }
  }

  return (
    <SecuritySurface>
      <div
        role="region"
        aria-label={`${approval.botName} — ${subtitle}`}
        data-shared-bot-approval-card={approval.promptId}
        data-shared-bot-approval-kind="non_owner_request"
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
                {approval.botName}
              </span>
            </div>
            <div className="mt-0.5 text-xs font-medium text-muted-foreground">{subtitle}</div>
          </div>
        </div>

        {requestPreview ? (
          <p
            data-shared-bot-approval-request=""
            className="m-0 line-clamp-3 rounded-md bg-muted/60 px-2.5 py-1.5 text-xs leading-relaxed whitespace-pre-wrap text-foreground/90"
          >
            {requestPreview}
          </p>
        ) : null}

        <input
          type="text"
          value={guidance}
          disabled={submitting}
          data-shared-bot-approval-guidance=""
          placeholder={t(
            'people.chat.botApproval.privateGuidancePlaceholder',
            'Add private instructions for {{botName}} (optional)…',
            { botName: approval.botName }
          )}
          onChange={(event) => setGuidance(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault()
              void submitDecision('approve')
            }
          }}
          className="h-7 min-w-0 w-full rounded-md border border-border bg-input px-2 text-xs text-foreground placeholder:text-muted-foreground outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-50"
        />

        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            type="button"
            size="xs"
            variant="default"
            disabled={submitting}
            data-shared-bot-approval-approve-run=""
            onClick={() => void submitDecision('approve')}
          >
            {submittingDecision === 'approve' ? (
              <>
                <Loader2 className="size-3 animate-spin" aria-hidden />
                {t('people.chat.botApproval.approving', 'Approving…')}
              </>
            ) : (
              t('people.chat.botApproval.approveAndRun', 'Approve & run')
            )}
          </Button>
          <Button
            type="button"
            size="xs"
            variant="secondary"
            disabled={submitting}
            title={t('people.chat.botApproval.alwaysTrustTitle', 'Always trust {{requester}}', {
              requester: requesterName
            })}
            data-shared-bot-approval-always-trust=""
            onClick={() => void submitDecision('approve_and_trust')}
          >
            {submittingDecision === 'approve_and_trust' ? (
              <>
                <Loader2 className="size-3 animate-spin" aria-hidden />
                {t('people.chat.botApproval.approving', 'Approving…')}
              </>
            ) : (
              t('people.chat.botApproval.alwaysTrust', 'Always trust')
            )}
          </Button>
          <Button
            type="button"
            size="xs"
            variant="outline"
            disabled={submitting}
            data-shared-bot-approval-decline=""
            onClick={() => void submitDecision('deny')}
          >
            {submittingDecision === 'deny' ? (
              <>
                <Loader2 className="size-3 animate-spin" aria-hidden />
                {t('people.chat.botApproval.declining', 'Declining…')}
              </>
            ) : (
              t('people.chat.botApproval.decline', 'Decline')
            )}
          </Button>
        </div>

        {errorMessage ? (
          <div role="alert" className="text-2xs text-destructive">
            {errorMessage}
          </div>
        ) : null}
      </div>
    </SecuritySurface>
  )
}
