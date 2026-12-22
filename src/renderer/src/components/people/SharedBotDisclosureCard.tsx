// Owner-only card for a discussion turn that may carry something private: the exact text that would go to
// the other person's Bot, why it was held, and Share, Edit or Keep private.
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import type {
  DisclosureReason,
  SharedBotDisclosureBasis
} from '../../../../shared/bots/shared-bot-pending-approvals'
import { DISCUSSION_TURN_MAX_CHARS } from '../../../../shared/conversations/discussion'
import {
  SharedBotApprovalShell,
  SharedBotDecisionButton,
  useSharedBotDecision,
  type SharedBotDecisionCardProps
} from './SharedBotApprovalShell'

const HELD_BACK: SharedBotDisclosureBasis = {
  sources: [],
  usesOwnerAnswer: false,
  contains: [],
  blocked: true
}

function reasonLabel(reason: DisclosureReason, t: Translate): string {
  switch (reason) {
    case 'internal_markup':
      return t('people.chat.disclosure.reasons.internalMarkup', 'internal instructions')
    case 'private_key':
      return t('people.chat.disclosure.reasons.privateKey', 'a private key')
    case 'credential':
      return t('people.chat.disclosure.reasons.credential', 'a credential or secret')
    case 'local_path':
      return t('people.chat.disclosure.reasons.localPath', 'a file path on this computer')
    case 'owner_instructions':
      return t('people.chat.disclosure.reasons.ownerInstructions', 'your private instructions')
    case 'consult_quote':
      return t(
        'people.chat.disclosure.reasons.consultQuote',
        "a long passage copied from another bot's private answer"
      )
    case 'consulted':
      return t('people.chat.disclosure.reasons.consulted', "a local bot's private answer")
    case 'owner_answer':
      return t('people.chat.disclosure.reasons.ownerAnswer', 'your answer')
    case 'amount':
      return t('people.chat.disclosure.reasons.amount', 'an amount of money')
    case 'money_percentage':
      return t('people.chat.disclosure.reasons.moneyPercentage', 'a percentage about money')
    case 'email':
      return t('people.chat.disclosure.reasons.email', 'an email address')
    case 'phone':
      return t('people.chat.disclosure.reasons.phone', 'a phone number')
    case 'schedule':
      return t('people.chat.disclosure.reasons.schedule', 'a deadline, launch or release date')
    case 'path_like':
      return t('people.chat.disclosure.reasons.pathLike', 'text that looks like a path')
  }
}

function basisLines(basis: SharedBotDisclosureBasis, t: Translate): string[] {
  const from = [
    ...basis.sources,
    ...(basis.usesOwnerAnswer
      ? [t('people.chat.disclosure.reasons.ownerAnswer', 'your answer')]
      : [])
  ]
  const items = basis.contains.map((reason) => reasonLabel(reason, t)).join(' · ')
  return [
    ...(from.length > 0
      ? [
          t('people.chat.disclosure.basedOn', 'Based on: {{sources}}', {
            sources: from.join(' · ')
          })
        ]
      : []),
    ...(basis.blocked
      ? [
          t(
            'people.chat.disclosure.blocked',
            "Can't be shared as written. It contains: {{items}}",
            { items }
          )
        ]
      : items
        ? [t('people.chat.disclosure.mentions', 'It mentions: {{items}}', { items })]
        : [])
  ]
}

export function SharedBotDisclosureCard({
  approval,
  bot = null,
  compact = false,
  onRespond
}: SharedBotDecisionCardProps): React.JSX.Element {
  const t = useTranslate()
  const { submitting, errorMessage, submit } = useSharedBotDecision({ approval, onRespond })
  const [draft, setDraft] = useState<string | null>(null)
  const text = approval.requestText ?? ''
  // Without its basis nothing says the text is safe to offer, so it is held back.
  const basis = approval.disclosure ?? HELD_BACK
  const busy = submitting !== null
  const edited = draft?.trim() ?? ''
  const subtitle = t('people.chat.disclosure.title', "Share this with {{owner}}'s Bot?", {
    owner:
      approval.requesterDisplayName?.trim() ||
      t('people.chat.botApproval.externalRequester', 'External requester')
  })
  const sending = t('people.chat.botApproval.sending', 'Sending…')
  return (
    <SharedBotApprovalShell
      approval={approval}
      bot={bot}
      compact={compact}
      subtitle={subtitle}
      errorMessage={errorMessage}
    >
      {draft === null ? (
        <p
          data-shared-bot-disclosure-text=""
          tabIndex={0}
          className="scrollbar-sleek m-0 max-h-60 overflow-y-auto rounded-md bg-background px-2.5 py-1.5 text-xs leading-relaxed break-words whitespace-pre-wrap text-foreground/90"
        >
          {text}
        </p>
      ) : (
        <Textarea
          autoFocus
          value={draft}
          disabled={busy}
          maxLength={DISCUSSION_TURN_MAX_CHARS}
          aria-label={t('people.chat.disclosure.editLabel', 'Text to send')}
          onChange={(event) => setDraft(event.target.value)}
          className="max-h-60 min-h-20"
        />
      )}
      {basisLines(basis, t).map((line) => (
        <div key={line} className="text-2xs text-muted-foreground">
          {line}
        </div>
      ))}
      <div className="flex flex-wrap items-center gap-1.5">
        {draft === null ? (
          <>
            {basis.blocked ? null : (
              <SharedBotDecisionButton
                variant="ghost"
                disabled={busy}
                busy={submitting === 'approve'}
                busyLabel={sending}
                onClick={() => void submit('approve')}
              >
                {t('people.chat.disclosure.share', 'Share')}
              </SharedBotDecisionButton>
            )}
            <Button
              type="button"
              size="xs"
              variant="ghost-muted"
              disabled={busy}
              onClick={() => setDraft(text)}
            >
              {t('people.chat.disclosure.edit', 'Edit')}
            </Button>
          </>
        ) : (
          <>
            <SharedBotDecisionButton
              variant="ghost"
              disabled={busy || !edited}
              busy={submitting === 'approve'}
              busyLabel={sending}
              onClick={() => void submit('approve', edited)}
            >
              {t('people.chat.disclosure.sendEdited', 'Send edited text')}
            </SharedBotDecisionButton>
            <Button
              type="button"
              size="xs"
              variant="ghost-muted"
              disabled={busy}
              onClick={() => setDraft(null)}
            >
              {t('people.chat.disclosure.cancelEdit', 'Cancel')}
            </Button>
          </>
        )}
        <SharedBotDecisionButton
          variant="ghost-muted"
          disabled={busy}
          busy={submitting === 'deny'}
          busyLabel={sending}
          onClick={() => void submit('deny')}
        >
          {t('people.chat.disclosure.keepPrivate', 'Keep private')}
        </SharedBotDecisionButton>
      </div>
    </SharedBotApprovalShell>
  )
}
