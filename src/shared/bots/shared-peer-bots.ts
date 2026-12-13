// Permitted peer bots owned by other users in synced 1:1 DMs and unified group chats.

export type SharedPeerBot = {
  botId: string
  name: string
  ownerAccountId: string
  ownerDisplayName: string
  ownerHandle: string | null
  conversationId: string
  conversationKind: 'direct' | 'group'
  conversationTitle: string
  mentionableBy: 'members'
}

export function formatSharedPeerBots(peers: readonly SharedPeerBot[]): string {
  if (peers.length === 0) {
    return ''
  }
  const lines = peers.map((peer) => {
    const handlePart = peer.ownerHandle ? `  owner_handle=${peer.ownerHandle}` : ''
    const where =
      peer.conversationKind === 'group'
        ? `in group ${JSON.stringify(peer.conversationTitle)}`
        : `in DM with ${JSON.stringify(peer.conversationTitle)}`
    return `  ${peer.name}  owner=${peer.ownerDisplayName}${handlePart}  bot_id=${peer.botId}  ${where}  conversation=${peer.conversationId}`
  })
  return ['Shared peer bots (permitted for handoff):', ...lines].join('\n')
}
