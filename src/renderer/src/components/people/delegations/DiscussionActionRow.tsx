// What the viewer may do with a discussion now: on its card in the chat and in its opened item.
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type { DelegationView } from '../../../../../shared/conversations/delegation-wire'
import {
  discussionAwaitsApprovalBy,
  type DiscussionView
} from '../../../../../shared/conversations/discussion'
import type { AccountId } from '../../../../../shared/conversations/people'
import type { DiscussionActions } from './use-discussion-controls'

export function DiscussionActionRow({
  delegation,
  discussion,
  viewerAccountId,
  viewerIsGroupAdmin,
  busy,
  actions
}: {
  delegation: DelegationView
  discussion: DiscussionView
  viewerAccountId: AccountId
  viewerIsGroupAdmin: boolean
  busy: boolean
  actions: DiscussionActions
}): React.JSX.Element | null {
  const t = useTranslate()
  const ownsOne =
    viewerAccountId === delegation.fromAccountId || viewerAccountId === delegation.toAccountId
  const waiting = discussion.turnCount === 0 && delegation.state === 'requested'
  const active = discussion.phase === 'active'
  const button = (label: string, onClick: () => void): React.JSX.Element => (
    <Button type="button" variant="ghost-muted" size="xs" disabled={busy} onClick={onClick}>
      {label}
    </Button>
  )
  if (discussion.phase === 'closed' || !(ownsOne || (viewerIsGroupAdmin && active))) {
    return null
  }
  return (
    <div data-discussion-actions="" className="flex shrink-0 items-center gap-0.5">
      {active && waiting && ownsOne
        ? button(t('people.discussion.stop', 'Stop'), actions.onEnd)
        : null}
      {/* After its last turn a discussion only waits to be closed. */}
      {active && !(waiting && ownsOne) && discussion.nextSpeakerBotId
        ? button(t('people.discussion.pause', 'Pause'), actions.onPause)
        : null}
      {discussion.pauseReason === 'approval' ? (
        <>
          {discussionAwaitsApprovalBy(discussion, viewerAccountId)
            ? button(t('people.discussion.approve', 'Approve'), actions.onApprove)
            : null}
          {actions.onRequestChanges
            ? button(
                t('people.discussion.requestChanges', 'Request changes'),
                actions.onRequestChanges
              )
            : null}
          {button(t('people.discussion.decline', 'Decline'), actions.onEnd)}
        </>
      ) : !active ? (
        <>
          {button(t('people.discussion.continue', 'Continue'), actions.onContinue)}
          {button(t('people.discussion.end', 'End'), actions.onEnd)}
        </>
      ) : null}
    </div>
  )
}
