// A group's links and the people who asked to join, for its owner and admins.
import { useCallback, useEffect, useState } from 'react'
import { useMountedRef } from '@/hooks/useMountedRef'
import type {
  ChatError,
  ConversationId,
  GroupInviteView,
  GroupJoinRequestView
} from '../../../../shared/conversations/chat-view'
import { getChatClientStore } from '../people/chat-client-store'
import { copyInviteText } from './copy-invite-link'
import { settledInviteCall } from './invite-call'
import { useInviteList } from './use-invite-list'
import type { FreshInviteLink } from './use-personal-invites'

const SECONDS_PER_DAY = 86_400

export type GroupInviteChoices = { showNameInPreview: boolean; requiresApproval: boolean }

export type GroupInvites = {
  /** Null until the first answer. The whole address is only in `fresh`. */
  links: readonly GroupInviteView[] | null
  requests: readonly GroupJoinRequestView[] | null
  listError: ChatError | null
  reload: () => void
  creating: boolean
  createError: ChatError | null
  fresh: FreshInviteLink | null
  create: (choices: GroupInviteChoices & { days: number }) => void
  clearFresh: () => void
  /** Each resolves with what went wrong, or null. */
  update: (inviteId: string, change: Partial<GroupInviteChoices>) => Promise<ChatError | null>
  turnOff: (inviteId: string) => Promise<ChatError | null>
  decide: (requestId: string, decision: 'approve' | 'decline') => Promise<ChatError | null>
}

const withoutAddress = (link: GroupInviteView): GroupInviteView => ({ ...link, url: null })

export function useGroupInvites(conversationId: ConversationId): GroupInvites {
  const { api } = getChatClientStore()
  const mounted = useMountedRef()
  const [creating, setCreating] = useState(false)
  const [createError, setCreateError] = useState<ChatError | null>(null)
  const [fresh, setFresh] = useState<FreshInviteLink | null>(null)

  const readLinks = useCallback(async () => {
    const result = await settledInviteCall(api?.listGroupInvites({ conversationId }))
    return result.ok
      ? { ok: true as const, value: result.value.filter((link) => link.revokedAt === null) }
      : result
  }, [api, conversationId])
  const readRequests = useCallback(
    () => settledInviteCall(api?.listGroupJoinRequests({ conversationId })),
    [api, conversationId]
  )
  const links = useInviteList<GroupInviteView, ChatError>(readLinks, (link) => link.inviteId)
  const requests = useInviteList<GroupJoinRequestView, ChatError>(
    readRequests,
    (request) => request.requestId
  )
  const refreshRequests = requests.refresh
  useEffect(
    () =>
      api?.onJoinRequestsChanged?.((event) => {
        if (event.conversationId === conversationId) {
          refreshRequests()
        }
      }),
    [api, conversationId, refreshRequests]
  )

  const create = async ({
    days,
    ...choices
  }: GroupInviteChoices & { days: number }): Promise<void> => {
    setCreating(true)
    setCreateError(null)
    const result = await settledInviteCall(
      api?.createGroupInvite({
        conversationId,
        expiresInSeconds: days * SECONDS_PER_DAY,
        ...choices
      })
    )
    const url = result.ok ? result.value.url : null
    const copied = url !== null && (await copyInviteText(url))
    if (!mounted.current) {
      return
    }
    setCreating(false)
    if (!result.ok || url === null) {
      setCreateError(result.ok ? { kind: 'refused', reason: 'rejected' } : result.error)
      return
    }
    const link = withoutAddress(result.value)
    setFresh({ inviteId: link.inviteId, url, copied })
    links.change((current) => [link, ...current])
  }

  const turnOff: GroupInvites['turnOff'] = async (inviteId) => {
    const result = await settledInviteCall(api?.revokeGroupInvite({ conversationId, inviteId }))
    // A link that is not there any more is off as well.
    if (!result.ok && result.error.kind !== 'not-found') {
      return result.error
    }
    if (mounted.current) {
      setFresh((current) => (current?.inviteId === inviteId ? null : current))
      links.change((current) => current.filter((link) => link.inviteId !== inviteId))
    }
    return null
  }

  const decide: GroupInvites['decide'] = async (requestId, decision) => {
    const result = await settledInviteCall(
      api?.decideGroupJoinRequest({ conversationId, requestId, decision })
    )
    const answered =
      !result.ok &&
      (result.error.kind === 'not-found' ||
        (result.error.kind === 'refused' && result.error.reason === 'join-request-decided'))
    if (mounted.current && (result.ok || answered)) {
      requests.change((current) => current.filter((request) => request.requestId !== requestId))
    } else if (mounted.current && !result.ok && result.error.kind === 'refused') {
      // Another refusal can mean the list is out of date as well.
      refreshRequests()
    }
    if (result.ok) {
      return null
    }
    return answered ? { kind: 'refused', reason: 'join-request-decided' } : result.error
  }

  return {
    links: links.items,
    requests: requests.items,
    listError: links.error ?? requests.error,
    reload: () => {
      links.reload()
      requests.reload()
    },
    creating,
    createError,
    fresh,
    create: (choices) => void create(choices),
    clearFresh: () => setFresh(null),
    update: async (inviteId, change) => {
      const result = await settledInviteCall(
        api?.updateGroupInvite({ conversationId, inviteId, ...change })
      )
      if (!result.ok) {
        return result.error
      }
      if (mounted.current) {
        const changed = withoutAddress(result.value)
        links.change((current) =>
          current.map((link) => (link.inviteId === inviteId ? changed : link))
        )
      }
      return null
    },
    turnOff,
    decide
  }
}
