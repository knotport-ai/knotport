// Queries the signed-in user's synced 1:1 DMs and unified group chats for active Bots
// owned by other users that permit member mentions (`mentionableBy === 'members'`).
import type { SharedPeerBot } from '../../shared/bots/shared-peer-bots'
import type { ChatSnapshot, GroupBotMemberView } from '../../shared/conversations/chat-view'
import type { PeopleSnapshot } from '../../shared/conversations/people'
import type { ChatService } from '../people/chat/chat-service'
import { getActiveChatService, getActivePeopleService } from '../people/chat/chat-service-slot'
import type { PeopleService } from '../people/people-service'

type OwnerIdentity = { displayName: string; handle: string | null }

function buildPeopleIndex(snapshot: PeopleSnapshot | null | undefined): Map<string, OwnerIdentity> {
  const index = new Map<string, OwnerIdentity>()
  if (!snapshot || snapshot.status !== 'ready') {
    return index
  }
  index.set(snapshot.me.id, {
    displayName: snapshot.me.name,
    handle: snapshot.me.knotportId
  })
  for (const contact of snapshot.contacts) {
    index.set(contact.person.id, {
      displayName: contact.person.name,
      handle: contact.person.knotportId
    })
  }
  return index
}

function isPermittedPeerBot(bot: GroupBotMemberView, ownAccountId: string): boolean {
  return (
    bot.membershipState === 'active' &&
    bot.mentionableBy === 'members' &&
    bot.ownerAccountId !== ownAccountId
  )
}

export function extractPermittedSharedPeerBots(
  chatSnapshot: ChatSnapshot | null | undefined,
  peopleSnapshot?: PeopleSnapshot | null
): SharedPeerBot[] {
  if (!chatSnapshot || chatSnapshot.status !== 'ready') {
    return []
  }
  const ownAccountId = chatSnapshot.accountId
  const peopleIndex = buildPeopleIndex(peopleSnapshot)
  const seen = new Set<string>()
  const results: SharedPeerBot[] = []

  const addPeerBot = (
    bm: GroupBotMemberView,
    conversationId: string,
    conversationKind: 'direct' | 'group',
    conversationTitle: string,
    memberDisplayNames?: ReadonlyMap<string, string>
  ): void => {
    if (!isPermittedPeerBot(bm, ownAccountId)) {
      return
    }
    const dedupeKey = `${bm.botId}\0${conversationId}`
    if (seen.has(dedupeKey)) {
      return
    }
    seen.add(dedupeKey)
    const knownOwner = peopleIndex.get(bm.ownerAccountId)
    const ownerDisplayName =
      memberDisplayNames?.get(bm.ownerAccountId) ?? knownOwner?.displayName ?? bm.ownerAccountId
    results.push({
      botId: bm.botId,
      name: bm.displayName,
      ownerAccountId: bm.ownerAccountId,
      ownerDisplayName,
      ownerHandle: knownOwner?.handle ?? null,
      conversationId,
      conversationKind,
      conversationTitle,
      mentionableBy: 'members'
    })
  }

  for (const dm of Object.values(chatSnapshot.conversationsByPeer)) {
    if (!dm?.botMembers?.length) {
      continue
    }
    const peerTitle = peopleIndex.get(dm.peerAccountId)?.displayName ?? dm.peerAccountId
    for (const bm of dm.botMembers) {
      addPeerBot(bm, dm.id, 'direct', peerTitle)
    }
  }

  for (const group of chatSnapshot.groups ?? []) {
    if (group.closedAt || !group.botMembers.length) {
      continue
    }
    const memberNames = new Map<string, string>()
    for (const member of group.members) {
      if (member.displayName) {
        memberNames.set(member.accountId, member.displayName)
      }
    }
    const title = group.title.trim() || 'Group chat'
    for (const bm of group.botMembers) {
      addPeerBot(bm, group.id, 'group', title, memberNames)
    }
  }

  return results.sort(
    (a, b) =>
      a.name.localeCompare(b.name) ||
      a.ownerDisplayName.localeCompare(b.ownerDisplayName) ||
      a.conversationTitle.localeCompare(b.conversationTitle) ||
      a.conversationId.localeCompare(b.conversationId)
  )
}

export async function listPermittedSharedPeerBots(options?: {
  chat?: Pick<ChatService, 'snapshot' | 'snapshotAsync'> | null
  people?: Pick<PeopleService, 'snapshot'> | null
}): Promise<SharedPeerBot[]> {
  const chat = options?.chat !== undefined ? options.chat : getActiveChatService()
  if (!chat) {
    return []
  }
  const chatSnapshot =
    typeof chat.snapshotAsync === 'function'
      ? await chat.snapshotAsync().catch(() => chat.snapshot())
      : chat.snapshot()
  const people = options?.people !== undefined ? options.people : getActivePeopleService()
  return extractPermittedSharedPeerBots(chatSnapshot, people?.snapshot())
}

export async function sharedPeerBotsField(): Promise<{ sharedPeerBots?: SharedPeerBot[] }> {
  const sharedPeerBots = await listPermittedSharedPeerBots().catch(() => [])
  return sharedPeerBots.length > 0 ? { sharedPeerBots } : {}
}
