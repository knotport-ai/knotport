import { getIntlLocale } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'
import { formatUiRelativeTimeFromDate } from '@/i18n/relative-time-format'
import { formatFileSize } from '../../../../shared/text/format-bytes'
import type {
  CollaborationActivity,
  CollaborationFileRevision,
  SpaceFile,
  SpaceInviteState,
  SpaceMember,
  SpaceRole,
  SpaceSummary
} from './shared-spaces-model'
import { memberName } from './shared-spaces-model'

/** What an activity or revision line needs to name people, bots and files. */
export type SpaceNames = {
  members: readonly SpaceMember[]
  files: readonly SpaceFile[]
}

export function roleLabel(role: SpaceRole, t: Translate): string {
  switch (role) {
    case 'owner':
      return t('sharedSpaces.role.owner', 'Owner')
    case 'member':
      return t('sharedSpaces.role.member', 'Member')
    case 'guest':
      return t('sharedSpaces.role.guest', 'Guest')
  }
}

export function roleAccessLabel(role: SpaceRole, t: Translate): string {
  switch (role) {
    case 'owner':
      return t('sharedSpaces.roleAccess.owner', 'Manages members and access')
    case 'member':
      return t('sharedSpaces.roleAccess.member', 'Can chat and add file versions')
    case 'guest':
      return t('sharedSpaces.roleAccess.guest', 'Can view only')
  }
}

export function inviteStatusLabel(status: SpaceInviteState, t: Translate): string {
  switch (status) {
    case 'pending':
      return t('sharedSpaces.inviteState.pending', 'Invitation pending')
    case 'accepted':
      return t('sharedSpaces.inviteState.accepted', 'Accepted')
    case 'declined':
      return t('sharedSpaces.inviteState.declined', 'Declined')
    case 'revoked':
      return t('sharedSpaces.inviteState.revoked', 'Revoked')
    case 'expired':
      return t('sharedSpaces.inviteState.expired', 'Expired')
  }
}

export function spaceSubtitle(
  space: SpaceSummary,
  people: number | null,
  bots: number,
  t: Translate
): string {
  const kind =
    space.kind === 'direct'
      ? t('sharedSpaces.kind.direct', 'Shared with one person')
      : t('sharedSpaces.kind.group', 'Shared space')
  if (people === null) {
    return kind
  }
  const peopleText = t('sharedSpaces.peopleCount', '{{count}} people', { count: people })
  if (bots === 0) {
    return `${kind} · ${peopleText}`
  }
  return t('sharedSpaces.peopleAndBots', '{{kind}} · {{people}} and {{bots}}', {
    kind,
    people: peopleText,
    bots: t('sharedSpaces.botCount', '{{count}} bots', { count: bots })
  })
}

export function revisionLabel(revision: { number: number }, t: Translate): string {
  return t('sharedSpaces.version', 'Version {{number}}', { number: revision.number })
}

function actorDisplayName(
  actor: CollaborationActivity['actor'],
  members: readonly SpaceMember[],
  t: Translate
): string {
  const fallback = actor.displayName?.trim() || t('sharedSpaces.someone', 'Someone')
  return actor.kind === 'person' ? memberName(members, actor.id, fallback) : fallback
}

/** "Build assistant · Published by Nora Patel" for approved bot output, else the person's name. */
export function revisionAuthorLabel(
  revision: Pick<CollaborationFileRevision, 'createdBy' | 'approvedBy'>,
  members: readonly SpaceMember[],
  t: Translate
): string {
  const author = actorDisplayName(revision.createdBy, members, t)
  if (revision.createdBy.kind === 'bot' && revision.approvedBy) {
    return t('sharedSpaces.botPublishedBy', '{{bot}} · Published by {{person}}', {
      bot: author,
      person: memberName(members, revision.approvedBy, t('sharedSpaces.someone', 'Someone'))
    })
  }
  return author
}

export function revisionSizeLabel(revision: Pick<CollaborationFileRevision, 'sizeBytes'>): string {
  return formatFileSize(revision.sizeBytes)
}

export function updatedLabel(value: string, t: Translate): string {
  return t('sharedSpaces.updated', 'Updated {{when}}', {
    when: formatUiRelativeTimeFromDate(value, t('sharedSpaces.recently', 'recently'))
  })
}

export function activityTime(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) {
    return ''
  }
  const now = new Date()
  const sameDay = date.toDateString() === now.toDateString()
  return new Intl.DateTimeFormat(
    getIntlLocale(),
    sameDay ? { hour: 'numeric', minute: '2-digit' } : { month: 'short', day: 'numeric' }
  ).format(date)
}

/** "Ends Dec 17" for tight rows; the review dialog shows the full time. */
export function expiryShortLabel(value: string, t: Translate): string {
  const ms = Date.parse(value)
  if (Number.isNaN(ms) || ms <= Date.now()) {
    return t('sharedSpaces.expired', 'Expired')
  }
  return t('sharedSpaces.expires', 'Ends {{when}}', {
    when: new Intl.DateTimeFormat(getIntlLocale(), { month: 'short', day: 'numeric' }).format(
      new Date(ms)
    )
  })
}

export function expiryLabel(value: string, t: Translate): string {
  const ms = Date.parse(value)
  if (Number.isNaN(ms)) {
    return t('sharedSpaces.expiryUnknown', 'Expiry unknown')
  }
  if (ms <= Date.now()) {
    return t('sharedSpaces.expired', 'Expired')
  }
  return t('sharedSpaces.expires', 'Ends {{when}}', {
    when: new Intl.DateTimeFormat(getIntlLocale(), {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit'
    }).format(new Date(ms))
  })
}

function targetLabel(target: CollaborationActivity['target'], names: SpaceNames): string | null {
  if (target.kind === 'file' || target.kind === 'revision') {
    return names.files.find((file) => file.fileId === target.id)?.name ?? null
  }
  if (target.kind === 'account' || target.kind === 'member' || target.kind === 'membership') {
    return memberName(names.members, target.id, '') || null
  }
  return null
}

/** The action half of an activity line; the actor name is set in bold before it. */
export function activitySentence(
  item: CollaborationActivity,
  names: SpaceNames,
  t: Translate
): { actor: string; action: string; detail: string | null } {
  const actor = actorDisplayName(item.actor, names.members, t)
  const label = targetLabel(item.target, names)
  const version = item.version ? revisionLabel({ number: item.version }, t) : null
  const fileDetail = label && version ? `${label} · ${version}` : (label ?? version)
  switch (item.type) {
    case 'space.created':
      return {
        actor,
        action: t('sharedSpaces.activity.created', 'created the space'),
        detail: null
      }
    case 'space.updated':
      return {
        actor,
        action: t('sharedSpaces.activity.updated', 'updated the space'),
        detail: null
      }
    case 'space.archived':
      return {
        actor,
        action: t('sharedSpaces.activity.archived', 'archived the space'),
        detail: null
      }
    case 'membership.joined':
      return {
        actor,
        action: t('sharedSpaces.activity.joined', 'accepted the invitation'),
        detail: item.status ? roleFromStatus(item.status, t) : null
      }
    case 'membership.changed':
      return {
        actor,
        action: t('sharedSpaces.activity.membershipChanged', 'changed access'),
        detail: label
      }
    case 'membership.left':
      return { actor, action: t('sharedSpaces.activity.left', 'left the space'), detail: null }
    case 'file.revision_published':
      return {
        actor,
        action: t('sharedSpaces.activity.filePublished', 'published a new file version'),
        detail: fileDetail
      }
    case 'output.published':
      return {
        actor,
        action: t('sharedSpaces.activity.outputPublished', 'posted an approved result'),
        detail: fileDetail
      }
    case 'document.created':
      return {
        actor,
        action: t('sharedSpaces.activity.documentCreated', 'created a document'),
        detail: label
      }
    case 'document.access_changed':
      return {
        actor,
        action: t('sharedSpaces.activity.documentAccess', 'changed document access'),
        detail: label
      }
    case 'document.restored':
      return {
        actor,
        action: t('sharedSpaces.activity.documentRestored', 'restored a document version'),
        detail: label
      }
    case 'bot.run_requested':
      return {
        actor,
        action: t('sharedSpaces.activity.runRequested', 'was asked to run'),
        detail: label
      }
    case 'bot.run_completed':
      return {
        actor,
        action: t('sharedSpaces.activity.runCompleted', 'finished a run'),
        detail: label
      }
    default:
      return {
        actor,
        action: t('sharedSpaces.activity.shareChanged', 'updated a share'),
        detail: label
      }
  }
}

function roleFromStatus(status: string, t: Translate): string | null {
  if (status === 'member' || status === 'guest' || status === 'owner') {
    return `${roleLabel(status, t)} · ${roleAccessLabel(status, t)}`
  }
  return null
}
