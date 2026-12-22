import { useCallback } from 'react'
import { personFaceOf } from '@/components/bots/BotGroupMosaic'
import { useUnifiedGroups } from '@/components/bots/use-unified-groups'
import { usePeople } from '@/components/people/use-people'
import type { PersonFace } from '@/components/people/people-view-model'

/** The face each person has everywhere else in the app, for avatars inside a shared doc. */
export function useDocumentPersonFace(conversationId: string): (accountId: string) => PersonFace {
  const { groups } = useUnifiedGroups()
  const { snapshot } = usePeople()
  const members = groups.find((group) => group.id === conversationId)?.members
  const contacts = snapshot.kind === 'ready' ? snapshot.contacts : undefined
  return useCallback(
    (accountId) => {
      const member = members?.find((entry) => entry.accountId === accountId)
      return (
        contacts?.find((entry) => entry.id === accountId)?.face ??
        personFaceOf(accountId, member?.avatarUrl ?? null)
      )
    },
    [contacts, members]
  )
}
