import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { useMountedRef } from '@/hooks/useMountedRef'
import { formatUiShortTimeAgo } from '@/i18n/short-time-ago'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import type { GroupJoinRequestView } from '../../../../shared/conversations/chat-view'
import { personFaceOf } from '../bots/BotGroupMosaic'
import { PersonAvatar } from '../people/PersonAvatar'
import { InviteSectionTitle, SoftPanel } from './InviteDialogParts'
import { groupInviteErrorSentence } from './invite-copy'
import type { GroupInvites } from './use-group-invites'

/** People who used a link that asks first. They come before everything else: someone is waiting. */
export function GroupJoinRequests({
  invites
}: {
  invites: GroupInvites
}): React.JSX.Element | null {
  const t = useTranslate()
  const { requests } = invites
  // The request it is about is no longer in the list, so the notice says whose it was.
  const [answered, setAnswered] = useState<string | null>(null)
  const notice =
    answered !== null ? (
      <p role="status" className="text-xs leading-4 text-muted-foreground">
        {t('invites.requests.answered', 'Someone already answered {{name}}’s request.', {
          name: answered
        })}
      </p>
    ) : null
  if (!requests?.length) {
    return notice && <SoftPanel data-group-join-requests="">{notice}</SoftPanel>
  }
  const decide: GroupInvites['decide'] = async (requestId, decision) => {
    setAnswered(null)
    const failure = await invites.decide(requestId, decision)
    if (failure?.kind === 'refused' && failure.reason === 'join-request-decided') {
      setAnswered(requests.find((request) => request.requestId === requestId)?.name ?? '')
      return null
    }
    return failure
  }
  return (
    <SoftPanel data-group-join-requests="" className="pb-1.5">
      <InviteSectionTitle>
        {t('invites.requests.title', '{{count}} people asked to join', {
          count: requests.length,
          defaultValue_one: '{{count}} person asked to join'
        })}
      </InviteSectionTitle>
      <ul className="mt-1 max-h-60 overflow-y-auto scrollbar-sleek">
        {requests.map((request) => (
          <JoinRequestRow key={request.requestId} request={request} decide={decide} />
        ))}
      </ul>
      {notice}
    </SoftPanel>
  )
}

function JoinRequestRow({
  request,
  decide
}: {
  request: GroupJoinRequestView
  decide: GroupInvites['decide']
}): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const mounted = useMountedRef()
  const [answering, setAnswering] = useState<'approve' | 'decline' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const answer = (decision: 'approve' | 'decline'): void => {
    setAnswering(decision)
    setError(null)
    void decide(request.requestId, decision).then((failure) => {
      if (mounted.current) {
        setAnswering(null)
        setError(failure ? groupInviteErrorSentence(t, failure) : null)
      }
    })
  }
  const asked = Date.parse(request.createdAt)
  return (
    <li className="min-w-0 py-1.5" data-join-request={request.requestId}>
      <div className="flex min-w-0 items-center gap-2.5">
        <PersonAvatar
          face={personFaceOf(request.accountId, request.avatarUrl)}
          name={request.name}
          className="size-8 shrink-0 text-sm"
        />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] leading-[18px] font-medium">{request.name}</p>
          <p className="truncate text-xs leading-4 text-muted-foreground">
            {[
              request.handle ? `@${request.handle}` : null,
              Number.isNaN(asked) ? null : formatUiShortTimeAgo(asked, intlLocale)
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
        </div>
        <Button
          type="button"
          variant="ghost-muted"
          size="toolbar"
          busy={answering === 'decline'}
          disabled={answering !== null}
          onClick={() => answer('decline')}
        >
          {t('invites.requests.decline', 'Decline')}
        </Button>
        <Button
          type="button"
          size="toolbar"
          busy={answering === 'approve'}
          disabled={answering !== null}
          onClick={() => answer('approve')}
        >
          {t('invites.requests.approve', 'Approve')}
        </Button>
      </div>
      {error ? (
        <p role="alert" className="mt-1 text-xs leading-4 text-destructive">
          {error}
        </p>
      ) : null}
    </li>
  )
}
