import React from 'react'
import { FriendRequestActions } from '@/components/people/FriendRequestActions'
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
      status={entry.gone ? 'stale' : 'needs_you'}
      statusLabel={
        entry.gone
          ? t('sharedTask.resolved', 'No longer pending')
          : t('activityInbox.friendRequestContext', 'Friend request')
      }
      context={context}
      selected={selected}
      onOpen={() => onOpened(entry)}
      footer={
        entry.gone ? null : <FriendRequestActions people={people} request={request} compact />
      }
    />
  )
}
