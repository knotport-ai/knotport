// The exact text the owners sign, word for word, who has signed it, and the viewer's own decision on it.
import { useState } from 'react'
import { Check, Circle, MoreHorizontal } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import type {
  DiscussionApproval,
  DiscussionApprovalEntry,
  DiscussionFinalDraftStatus,
  DiscussionFinalDraftView
} from '../../../../../shared/conversations/discussion-records'
import { discussionSignoffTierOf } from '../../../../../shared/conversations/discussion-signoff-policy'
import type { DiscussionAction } from '../../../../../shared/conversations/discussion-timeline'
import { DiscussionReplyField } from './DiscussionReplyField'
import { DiscussionSection } from './DiscussionSection'
import { discussionControlName, moreDiscussionControls } from './discussion-control-names'
import { signoffTierName } from './signoff-tier-words'
import type { DiscussionDecisions } from './use-discussion-decisions'

const NOTE_MAX_CHARS = 4_000

/** "Approved by Ben", or how the owner's own tier confirmed it without a click. */
export function discussionSignatureText(
  { method, tier }: Pick<DiscussionApprovalEntry, 'method' | 'tier'>,
  name: string,
  t: Translate
): string {
  return method === 'automatic'
    ? t(
        'people.discussion.ledger.confirmedAutomatically',
        'Confirmed for {{name}} automatically · {{tier}}',
        { name, tier: signoffTierName(discussionSignoffTierOf(tier ?? 'full_access'), t) }
      )
    : t('people.discussion.ledger.approvedBy', 'Approved by {{name}}', { name })
}

function draftStatus(status: DiscussionFinalDraftStatus, t: Translate): string | null {
  switch (status) {
    case 'pending_signoff':
      return t('people.discussion.draft.waiting', 'Waiting for approval')
    case 'agreed':
      return t('people.discussion.draft.agreed', 'Agreed')
    case 'superseded':
      return t('people.discussion.draft.superseded', 'Being changed')
    case 'declined':
      return t('people.discussion.draft.declined', 'Declined')
    case 'stopped':
      return t('people.discussion.draft.stopped', 'Not agreed')
    case 'other':
      return null
  }
}

export function DiscussionDraft({
  draft,
  approval,
  actions,
  nameOf,
  decisions
}: {
  draft: DiscussionFinalDraftView
  approval: DiscussionApproval | undefined
  actions: readonly DiscussionAction[]
  nameOf: (accountId: string) => string
  decisions: DiscussionDecisions
}): React.JSX.Element {
  const t = useTranslate()
  const [noting, setNoting] = useState(false)
  // Signatures belong to one draft; those of an earlier one were voided with it.
  const signed =
    approval && (approval.finalDraftVersion ?? draft.version) === draft.version ? approval : null
  const waiting = draft.status === 'pending_signoff'
  const pending = waiting
    ? (signed?.pendingAccountIds ??
      signed?.requiredAccountIds.filter(
        (id) => !signed.approved.some(({ accountId }) => accountId === id)
      ) ??
      [])
    : []
  const canApprove = waiting && actions.includes('approve')
  const canChange = waiting && actions.includes('request_changes')
  const more = moreDiscussionControls(actions)
  return (
    <DiscussionSection
      title={
        draft.version > 1
          ? t('people.discussion.draft.titleVersion', 'Final draft · Version {{version}}', {
              version: draft.version
            })
          : t('people.discussion.draft.title', 'Final draft')
      }
      detail={draftStatus(draft.status, t)}
    >
      <div
        data-discussion-final-draft={draft.version}
        data-final-draft-sha={draft.sha256}
        className="flex flex-col gap-3 rounded-xl bg-background px-3.5 py-3 shadow-[0_1px_2px_rgba(15,23,42,0.06)] dark:bg-muted/65 dark:shadow-[0_1px_3px_rgba(0,0,0,0.35)]"
      >
        {/* Plain, never rendered as Markdown: these are the very characters an approval covers. */}
        <p
          data-final-draft-text=""
          className="m-0 text-[13px] leading-[20px] break-words whitespace-pre-wrap text-foreground select-text"
        >
          {draft.text}
        </p>
        {draft.hasKeyActions ? (
          <div className="flex flex-col gap-1 text-xs text-muted-foreground">
            <span className="font-medium text-foreground">
              {t('people.discussion.draft.keyActions', 'Key actions')}
            </span>
            {draft.keyActions.length > 0 ? (
              <ul className="m-0 flex list-disc flex-col gap-0.5 pl-4">
                {draft.keyActions.map((action) => (
                  <li key={action} className="break-words">
                    {action}
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : null}
      </div>
      {signed && (signed.approved.length > 0 || pending.length > 0) ? (
        <ul className="m-0 flex list-none flex-col gap-1.5 p-0 text-xs text-muted-foreground">
          {signed.approved.map((entry) => (
            <li
              key={entry.accountId}
              data-discussion-signature={entry.method}
              className="flex items-start gap-1.5"
            >
              <Check className="mt-0.5 size-3 shrink-0 text-foreground/70" aria-hidden />
              <span className="min-w-0 break-words">
                {discussionSignatureText(entry, nameOf(entry.accountId), t)}
              </span>
            </li>
          ))}
          {pending.map((accountId) => (
            <li
              key={accountId}
              data-discussion-signature="pending"
              className="flex items-start gap-1.5"
            >
              <Circle className="mt-0.5 size-3 shrink-0 opacity-50" aria-hidden />
              <span className="min-w-0 break-words">
                {t(
                  'people.discussion.status.waitingForApproval',
                  'Waiting for {{name}} to approve',
                  {
                    name: nameOf(accountId)
                  }
                )}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      {canApprove || canChange ? (
        noting ? (
          <DiscussionReplyField
            label={t('people.discussion.draft.noteLabel', 'What to change')}
            placeholder={t('people.discussion.draft.notePlaceholder', 'What to change (optional)')}
            send={t('people.discussion.requestChanges', 'Request changes')}
            cancel={t('people.discussion.cancel', 'Cancel')}
            optional
            autoFocus
            maxLength={NOTE_MAX_CHARS}
            busy={decisions.busy}
            onSend={async (note) => {
              const sent = await decisions.requestChanges(note)
              if (sent) {
                setNoting(false)
              }
              return sent
            }}
            onCancel={() => setNoting(false)}
          />
        ) : (
          <div data-discussion-draft-actions="" className="flex items-center gap-1.5">
            {canApprove ? (
              <Button
                type="button"
                variant="secondary-pill"
                size="pill"
                data-discussion-approve=""
                disabled={decisions.busy}
                onClick={() => void decisions.approve(draft)}
              >
                {t('people.discussion.approve', 'Approve')}
              </Button>
            ) : null}
            {canChange ? (
              <Button
                type="button"
                variant="composer-pill"
                size="pill"
                data-discussion-request-changes=""
                disabled={decisions.busy}
                onClick={() => setNoting(true)}
              >
                {t('people.discussion.requestChanges', 'Request changes')}
              </Button>
            ) : null}
            <DiscussionMoreMenu controls={more} busy={decisions.busy} onPick={decisions.control} />
          </div>
        )
      ) : null}
    </DiscussionSection>
  )
}

export function DiscussionMoreMenu({
  controls,
  busy,
  onPick
}: {
  controls: ReturnType<typeof moreDiscussionControls>
  busy: boolean
  onPick: DiscussionDecisions['control']
}): React.JSX.Element | null {
  const t = useTranslate()
  return controls.length === 0 ? null : (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="composer-icon"
          size="icon-xs-round"
          disabled={busy}
          data-discussion-more=""
          aria-label={t('people.discussion.more', 'More discussion actions')}
        >
          <MoreHorizontal className="size-3.5" aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" collisionPadding={12}>
        {controls.map((control) => (
          <DropdownMenuItem
            key={control}
            data-discussion-control={control}
            onSelect={() => void onPick(control)}
          >
            {discussionControlName(control, t)}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
