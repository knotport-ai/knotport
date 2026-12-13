import React from 'react'
import { Loader2, UserPlus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { PersonAvatar } from '@/components/people/PersonAvatar'
import type { ContactRequestView } from '@/components/people/people-view-model'
import { usePeople } from '@/components/people/use-people'
import { ActivityInboxRow } from './ActivityInboxRow'

export type FriendRequestInboxEntry = {
  kind: 'friend-request'
  key: string
  at: number
  request: ContactRequestView
  gone?: true
  openedOnly?: true
}

export function FriendRequestEntryRow({
  entry,
  isFirst,
  selected,
  onOpened
}: {
  entry: FriendRequestInboxEntry
  isFirst?: boolean
  selected: boolean
  onOpened: (entry: FriendRequestInboxEntry) => void
}): React.JSX.Element {
  const { request } = entry
  const { person, note } = request
  const t = useTranslate()
  const people = usePeople()
  const activity = people.activity.requests.get(request.id)
  const pending = activity?.state.kind === 'pending' ? activity.answer : null
  const failed = activity?.state.kind === 'failed' ? activity.state.message : null
  const line = note
    ? t('activityInbox.friendRequestSentWithNote', '{{name}} sent you a friend request: {{note}}', {
        name: person.name,
        note
      })
    : t('activityInbox.friendRequestSent', '{{name}} sent you a friend request', {
        name: person.name
      })
  const context = person.handle
    ? t('activityInbox.friendRequestContextHandle', 'Friend request · {{handle}}', {
        handle: person.handle
      })
    : t('activityInbox.friendRequestContext', 'Friend request')

  return (
    <ActivityInboxRow
      rowKey={entry.key}
      isFirst={isFirst}
      avatar={<PersonAvatar face={person.face} name={person.name} className="size-4 text-[9px]" />}
      title={person.name}
      timestamp={request.sentAt}
      line={line}
      contextIcon={<UserPlus className="size-3" aria-hidden />}
      context={context}
      badge={entry.gone ? undefined : t('activityInbox.toDo', 'To do')}
      selected={selected}
      onOpen={() => onOpened(entry)}
      footer={
        entry.gone ? null : (
          <div
            className="flex min-w-0 flex-1 flex-col gap-1"
            data-friend-request-actions={request.id}
          >
            <div className="flex items-center gap-1.5">
              <Button
                type="button"
                size="xs"
                variant="secondary"
                disabled={pending !== null}
                data-friend-request-accept={request.id}
                onClick={() => people.actions.accept(request)}
              >
                {pending === 'accept' ? <Loader2 className="size-3 animate-spin" /> : null}
                {t('people.requests.accept', 'Accept')}
              </Button>
              <Button
                type="button"
                size="xs"
                variant="ghost"
                disabled={pending !== null}
                data-friend-request-decline={request.id}
                onClick={() => people.actions.decline(request)}
              >
                {pending === 'reject' ? <Loader2 className="size-3 animate-spin" /> : null}
                {t('people.requests.decline', 'Decline')}
              </Button>
            </div>
            {failed ? <p className="text-[11px] leading-4 text-destructive">{failed}</p> : null}
          </div>
        )
      }
    />
  )
}
