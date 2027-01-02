// The account's own personal links: the list, a new one, and turning one off.
import { useState } from 'react'
import { useMountedRef } from '@/hooks/useMountedRef'
import type {
  CreatePersonalInviteArgs,
  InviteError,
  PersonalInvite
} from '../../../../shared/invites/invite-view'
import { copyInviteText } from './copy-invite-link'
import { settledInviteCall } from './invite-call'
import { useInviteList } from './use-invite-list'

/** A new link, while it can still be read and copied. */
export type FreshInviteLink = { inviteId: string; url: string; copied: boolean }

export type PersonalInvites = {
  /** Null until the first answer. Links that ended are left out. */
  links: readonly PersonalInvite[] | null
  listError: InviteError | null
  reload: () => void
  creating: boolean
  createError: InviteError | null
  fresh: FreshInviteLink | null
  create: (args: CreatePersonalInviteArgs) => void
  clearFresh: () => void
  turnOff: (inviteId: string) => Promise<InviteError | null>
}

async function readLinks() {
  const result = await settledInviteCall(window.api?.invites?.listPersonal())
  return result.ok
    ? { ok: true as const, value: result.value.filter((link) => link.status === 'valid') }
    : result
}

export function usePersonalInvites(): PersonalInvites {
  const mounted = useMountedRef()
  const list = useInviteList<PersonalInvite, InviteError>(readLinks, (link) => link.inviteId)
  const [creating, setCreating] = useState(false)
  const [createError, setCreateError] = useState<InviteError | null>(null)
  const [fresh, setFresh] = useState<FreshInviteLink | null>(null)

  const create = async (args: CreatePersonalInviteArgs): Promise<void> => {
    setCreating(true)
    setCreateError(null)
    const result = await settledInviteCall(window.api?.invites?.createPersonal(args))
    const copied = result.ok && (await copyInviteText(result.value.url))
    if (!mounted.current) {
      return
    }
    setCreating(false)
    if (!result.ok) {
      setCreateError(result.error)
      return
    }
    const { url, ...link } = result.value
    setFresh({ inviteId: link.inviteId, url, copied })
    list.change((links) => [link, ...links])
  }

  const turnOff = async (inviteId: string): Promise<InviteError | null> => {
    const result = await settledInviteCall(window.api?.invites?.revokePersonal({ inviteId }))
    // A link that is not there any more is off as well.
    const gone =
      !result.ok &&
      result.error.kind === 'refused' &&
      (result.error.reason === 'not-found' || result.error.reason === 'revoked')
    if (!result.ok && !gone) {
      return result.error
    }
    if (mounted.current) {
      setFresh((current) => (current?.inviteId === inviteId ? null : current))
      list.change((links) => links.filter((link) => link.inviteId !== inviteId))
    }
    return null
  }

  return {
    links: list.items,
    listError: list.error,
    reload: list.reload,
    creating,
    createError,
    fresh,
    create: (args) => void create(args),
    clearFresh: () => setFresh(null),
    turnOff
  }
}
