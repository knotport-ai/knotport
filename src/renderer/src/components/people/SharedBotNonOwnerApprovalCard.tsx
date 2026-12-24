// Owner-only pre-execution approval card for external (non-owner) Bot requests & handoffs.
// Private guidance typed here stays strictly between owner and Bot, never exposed to peers.
import { useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import type { SharedBotNonOwnerDecision } from '../../../../shared/bots/shared-bot-pending-approvals'
import {
  SharedBotApprovalShell,
  SharedBotDecisionButton,
  useSharedBotDecision,
  type SharedBotDecisionCardProps
} from './SharedBotApprovalShell'

export function SharedBotNonOwnerApprovalCard({
  approval,
  bot = null,
  compact = false,
  onRespond
}: SharedBotDecisionCardProps): React.JSX.Element {
  const t = useTranslate()
  const {
    submitting: decided,
    errorMessage,
    submit
  } = useSharedBotDecision({ approval, onRespond })
  const [guidance, setGuidance] = useState('')
  const submitting = decided !== null
  const requesterName =
    approval.requesterDisplayName?.trim() ||
    approval.requesterAccountId?.trim() ||
    t('people.chat.botApproval.externalRequester', 'External requester')
  // Joining a discussion is not running a request: it covers every turn, and is never a handoff.
  const discussion = approval.discussion ?? null
  const fromBot = approval.fromBotName?.trim() || t('bots.groups.botTag', 'Bot')
  const subtitle = discussion
    ? discussion.role === 'initiator'
      ? t('people.discussion.headingWith', "Discussion with {{owner}}'s {{bot}}", {
          owner: requesterName,
          bot: fromBot
        })
      : t('people.discussion.headingFrom', "Discussion from {{owner}}'s {{bot}}", {
          owner: requesterName,
          bot: fromBot
        })
    : approval.fromBotName?.trim()
      ? t('people.chat.botApproval.handoffFrom', "Handoff from {{requester}}'s {{fromBot}}", {
          requester: requesterName,
          fromBot: approval.fromBotName.trim()
        })
      : t('people.chat.botApproval.requestFrom', 'Request from {{requester}}', {
          requester: requesterName
        })
  const requestPreview =
    discussion?.topic?.trim() || approval.requestText?.trim() || approval.detail?.trim() || ''

  const submitDecision = (decision: SharedBotNonOwnerDecision): Promise<void> =>
    submit(decision, decision === 'deny' ? undefined : guidance.trim() || undefined)

  return (
    <SharedBotApprovalShell
      approval={approval}
      bot={bot}
      compact={compact}
      subtitle={subtitle}
      errorMessage={errorMessage}
    >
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
        className="h-7 min-w-0 w-full rounded-md border border-border bg-input px-2 text-xs text-foreground placeholder:text-muted-foreground outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-50"
      />

      <div className="flex flex-wrap items-center gap-1.5">
        <SharedBotDecisionButton
          variant="ghost"
          disabled={submitting}
          data-shared-bot-approval-approve-run=""
          busy={decided === 'approve'}
          busyLabel={t('people.chat.botApproval.approving', 'Approving…')}
          onClick={() => void submitDecision('approve')}
        >
          {discussion
            ? t('people.discussion.join', 'Join')
            : t('people.chat.botApproval.approveAndRun', 'Approve & run')}
        </SharedBotDecisionButton>
        {discussion ? null : (
          <SharedBotDecisionButton
            variant="ghost-muted"
            disabled={submitting}
            title={t('people.chat.botApproval.alwaysTrustTitle', 'Always trust {{requester}}', {
              requester: requesterName
            })}
            data-shared-bot-approval-always-trust=""
            busy={decided === 'approve_and_trust'}
            busyLabel={t('people.chat.botApproval.approving', 'Approving…')}
            onClick={() => void submitDecision('approve_and_trust')}
          >
            {t('people.chat.botApproval.alwaysTrust', 'Always trust')}
          </SharedBotDecisionButton>
        )}
        <SharedBotDecisionButton
          variant="ghost-muted"
          disabled={submitting}
          data-shared-bot-approval-decline=""
          busy={decided === 'deny'}
          busyLabel={t('people.chat.botApproval.declining', 'Declining…')}
          onClick={() => void submitDecision('deny')}
        >
          {t('people.chat.botApproval.decline', 'Decline')}
        </SharedBotDecisionButton>
      </div>
    </SharedBotApprovalShell>
  )
}
