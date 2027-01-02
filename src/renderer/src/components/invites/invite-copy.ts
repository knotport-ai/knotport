// What an invite window says when a link cannot be used, or a request about one fails.
import type { Translate } from '@/i18n/use-translate'
import type { ChatError } from '../../../../shared/conversations/chat-view'
import type {
  InviteError,
  InvitePreview,
  InviteRefusal,
  InviteStatus
} from '../../../../shared/invites/invite-view'

export type InviteNotice = { title: string; detail?: string }

/** Why an invite leads nowhere. Null while it can still be accepted. */
export function inviteEndOf(preview: InvitePreview): Exclude<InviteRefusal, 'own-invite'> | null {
  if (preview.relationship === 'unable_to_join') {
    return preview.kind === 'personal' ? 'unable-to-connect' : 'unable-to-join'
  }
  if (preview.status === 'valid') {
    return preview.kind ? null : 'not-found'
  }
  return preview.status === 'invalid' ? 'not-found' : preview.status
}

/** Null: the service said only that the link is the account's own, not whether it still works. */
export function ownInviteNotice(t: Translate, status: InviteStatus | null): InviteNotice {
  const detail = t('invites.own.ended.detail', 'Make a new one to invite someone else.')
  switch (status) {
    case null:
      return { title: t('invites.own.title', 'This is your own invite link') }
    case 'valid':
      return {
        title: t('invites.own.title', 'This is your own invite link'),
        detail: t('invites.own.detail', 'Send it to the person you want to connect with.')
      }
    case 'expired':
      return { title: t('invites.own.ended.expired', 'Your invite link has expired'), detail }
    case 'revoked':
      return { title: t('invites.own.ended.revoked', 'Your invite link was turned off'), detail }
    case 'exhausted':
      return { title: t('invites.own.ended.exhausted', 'Your invite link is used up'), detail }
    case 'invalid':
      return { title: t('invites.own.ended.invalid', 'Your invite link doesn’t work'), detail }
  }
}

/** A refusal that trying again cannot change; null for one worth another try. */
export function inviteRefusalNotice(
  t: Translate,
  reason: InviteRefusal,
  isCode: boolean
): InviteNotice | null {
  switch (reason) {
    case 'unable-to-connect':
    case 'unable-to-join':
      // It never says why: the reason may be someone else's block.
      return {
        title: t('invites.ended.unable.title', 'You can’t use this invite'),
        detail: t('invites.ended.unable.detail', 'It doesn’t work with the account you’re using.')
      }
    case 'expired':
      return {
        title: t('invites.ended.expired.title', 'This invite has expired'),
        detail: t('invites.ended.askForNew', 'Ask the person who sent it for a new one.')
      }
    case 'revoked':
      return {
        title: t('invites.ended.revoked.title', 'This invite was turned off'),
        detail: t('invites.ended.askForNew', 'Ask the person who sent it for a new one.')
      }
    case 'exhausted':
      return {
        title: t('invites.ended.exhausted.title', 'This invite is used up'),
        detail: t('invites.ended.askForNew', 'Ask the person who sent it for a new one.')
      }
    case 'not-found':
    case 'code-invalid':
      return isCode || reason === 'code-invalid'
        ? {
            title: t('invites.ended.code.title', 'This code doesn’t work'),
            detail: t(
              'invites.ended.code.detail',
              'Codes last 10 minutes and work once for each person. Get a new one from the invite page.'
            )
          }
        : {
            title: t('invites.ended.invalid.title', 'This invite doesn’t work'),
            detail: t(
              'invites.ended.invalid.detail',
              'Check that you have the whole link, or ask for a new one.'
            )
          }
    case 'own-invite':
      return ownInviteNotice(t, null)
    case 'nearby-confirmation':
      return {
        title: t('invites.nearby.title', 'Finish your Nearby request first'),
        detail: t(
          'invites.nearby.detail',
          'You two already have an open request. Compare the codes in People to connect.'
        )
      }
    case 'group-closed':
      return {
        title: t('invites.ended.closed.title', 'This group is closed'),
        detail: t('invites.ended.closed.detail', 'No one new can join it.')
      }
    case 'too-many-active':
    case 'device-pending-review':
    case 'unsupported':
    case 'other':
      return null
  }
}

export function inviteErrorSentence(t: Translate, error: InviteError): string {
  switch (error.kind) {
    case 'off':
      return t('invites.error.signedOut', 'Sign in to use invites.')
    case 'unreachable':
      return t('invites.error.unreachable', 'Couldn’t reach Knotport. Check your connection.')
    case 'rate-limited':
      return rateLimitedSentence(t, error.retryAfterSeconds)
    case 'refused':
      break
  }
  if (error.reason === 'too-many-active') {
    return t(
      'invites.error.tooMany',
      'You have too many active links. Turn one off to make another.'
    )
  }
  if (error.reason === 'device-pending-review') {
    return t('invites.error.devicePending', 'Confirm this device first, then try again.')
  }
  if (error.reason === 'unsupported') {
    return t('invites.error.unsupported', 'Invites aren’t available on your server yet.')
  }
  return (
    inviteRefusalNotice(t, error.reason, false)?.title ??
    t('invites.error.other', 'That didn’t work. Try again.')
  )
}

/** The group routes answer with the chat's errors, whose usual sentences are about messages. */
export function groupInviteErrorSentence(t: Translate, error: ChatError): string {
  switch (error.kind) {
    case 'off':
      return t('invites.error.signedOut', 'Sign in to use invites.')
    case 'unreachable':
      return t('invites.error.unreachable', 'Couldn’t reach Knotport. Check your connection.')
    case 'rate-limited':
      return rateLimitedSentence(t, error.retryAfterSeconds)
    case 'not-found':
      return t('invites.error.linkGone', 'This link is no longer there.')
    case 'refused':
      break
  }
  if (error.reason === 'forbidden' || error.reason === 'not-contact') {
    return t('invites.error.adminsOnly', 'Only the group’s owner and admins can do this.')
  }
  if (error.reason === 'closed') {
    return t('invites.ended.closed.title', 'This group is closed')
  }
  if (error.reason === 'join-request-decided') {
    return t('invites.error.alreadyAnswered', 'Someone already answered this request.')
  }
  if (error.reason === 'join-request-unavailable') {
    return t('invites.error.cannotLetIn', 'This person can’t be let in.')
  }
  if (error.reason === 'device-pending-review') {
    return t('invites.error.devicePending', 'Confirm this device first, then try again.')
  }
  return t('invites.error.other', 'That didn’t work. Try again.')
}

function rateLimitedSentence(t: Translate, seconds: number): string {
  return t('invites.error.rateLimited', 'Too many tries. Try again in {{count}} minutes.', {
    count: Math.max(1, Math.ceil(seconds / 60)),
    defaultValue_one: 'Too many tries. Try again in {{count}} minute.'
  })
}
