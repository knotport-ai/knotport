// Localized formatting for unified group system / event rows and sidebar previews.
import type { Translate } from '@/i18n/use-translate'
import type {
  GroupConversationView,
  LastMessagePreview,
  MessageView
} from '../../../../shared/conversations/chat-view'

type GroupEventMessageLike =
  | Pick<MessageView, 'kind' | 'senderKind' | 'senderId' | 'body' | 'metadata'>
  | Pick<LastMessagePreview, 'kind' | 'senderKind' | 'senderId' | 'body' | 'metadata'>

function findGroupMemberDisplayName(
  group: GroupConversationView,
  id: unknown,
  fallbackDisplayName?: unknown
): string | null {
  if (typeof id === 'string') {
    const found = group.members.find((m) => m.accountId === id)
    if (found?.displayName?.trim()) {
      return found.displayName.trim()
    }
  }
  if (typeof fallbackDisplayName === 'string' && fallbackDisplayName.trim()) {
    return fallbackDisplayName.trim()
  }
  return null
}

function resolveGroupMemberDisplayName(
  group: GroupConversationView,
  t: Translate,
  id: unknown,
  fallbackDisplayName?: unknown
): string {
  const known = findGroupMemberDisplayName(group, id, fallbackDisplayName)
  if (known) {
    return known
  }
  if (typeof id === 'string' && id.trim()) {
    return id.trim()
  }
  return t('bots.groups.someone', 'Someone')
}

export function formatGroupEventText(
  message: GroupEventMessageLike,
  group: GroupConversationView,
  t: Translate
): string {
  const metadata = message.metadata
  const eventType = String(metadata?.event ?? '')
  const memberName = (id: unknown, fallback?: unknown): string =>
    resolveGroupMemberDisplayName(group, t, id, fallback)

  if (eventType === 'renamed' && typeof metadata?.group_title === 'string') {
    return t('bots.groups.eventRenamed', '{{actor}} renamed the group to {{title}}', {
      actor: memberName(metadata.actor_account_id ?? message.senderId, metadata.actor_display_name),
      title: metadata.group_title
    })
  }
  if (eventType === 'closed') {
    return t('bots.groups.eventClosed', '{{actor}} closed the group', {
      actor: memberName(
        metadata?.closed_by_account_id ?? metadata?.actor_account_id ?? message.senderId,
        metadata?.actor_display_name
      )
    })
  }
  if (eventType === 'bot_invited' && typeof metadata?.display_name === 'string') {
    return t('bots.groups.eventBotInvited', '{{actor}} invited {{bot}}', {
      actor: memberName(metadata.actor_account_id ?? message.senderId, metadata.actor_display_name),
      bot: metadata.display_name
    })
  }
  if (eventType === 'bot_removed') {
    const bot =
      typeof metadata?.display_name === 'string' && metadata.display_name.trim()
        ? metadata.display_name.trim()
        : 'Bot'
    return t('bots.groups.eventBotRemoved', '{{bot}} left the group', { bot })
  }
  if (eventType === 'joined') {
    const addedIds = Array.isArray(metadata?.added_account_ids) ? metadata.added_account_ids : []
    const actorId = metadata?.actor_account_id ?? message.senderId
    if (addedIds.length === 1 && typeof addedIds[0] === 'string' && addedIds[0] !== actorId) {
      return t('bots.groups.eventAddedMember', '{{actor}} added {{target}} to the group', {
        actor: memberName(actorId, metadata?.actor_display_name),
        target: memberName(addedIds[0], metadata?.target_display_name)
      })
    }
    if (addedIds.length > 1) {
      return t('bots.groups.eventAddedMembers', '{{actor}} added {{count}} people to the group', {
        actor: memberName(actorId, metadata?.actor_display_name),
        count: addedIds.length
      })
    }
    return t('bots.groups.eventJoined', '{{actor}} joined the group', {
      actor: memberName(
        typeof addedIds[0] === 'string' ? addedIds[0] : actorId,
        metadata?.actor_display_name
      )
    })
  }
  if (eventType === 'left' || eventType === 'removed') {
    const reason = String(metadata?.reason ?? '')
    const targetId = metadata?.account_id ?? metadata?.actor_account_id ?? message.senderId
    const actorId = metadata?.actor_account_id ?? message.senderId
    const knownTarget = findGroupMemberDisplayName(
      group,
      targetId,
      metadata?.target_display_name ??
        (eventType === 'left' ? metadata?.actor_display_name : undefined)
    )
    if (!knownTarget && message.body.trim()) {
      return message.body
    }
    if (eventType === 'removed' || reason === 'removed') {
      const target = knownTarget ?? memberName(targetId, metadata?.target_display_name)
      if (typeof actorId === 'string' && actorId !== targetId) {
        return t('bots.groups.eventRemovedBy', '{{actor}} removed {{target}} from the group', {
          actor: memberName(actorId, metadata?.actor_display_name),
          target
        })
      }
      return t('bots.groups.eventRemoved', '{{target}} was removed from the group', { target })
    }
    return t('bots.groups.eventLeft', '{{actor}} left the group', {
      actor:
        knownTarget ??
        memberName(targetId, metadata?.target_display_name ?? metadata?.actor_display_name)
    })
  }
  if (eventType === 'owner_transferred') {
    const newOwnerId = metadata?.new_owner_account_id
    const knownOwner = findGroupMemberDisplayName(
      group,
      newOwnerId,
      metadata?.new_owner_display_name
    )
    if (!knownOwner && message.body.trim()) {
      return message.body
    }
    return t('bots.groups.eventOwnerTransferred', '{{name}} is now the group owner', {
      name: knownOwner ?? memberName(newOwnerId, metadata?.new_owner_display_name)
    })
  }

  return message.body
}
