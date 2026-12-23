// Tells a turn which other Bots are here, and what it may ask of them.
import { BOT_KNOTPORT_CLI } from '../bot-knotport-cli'
import { BOT_QUIET_MARKER } from '../../../shared/bot-quiet-result'
import type { BotId, ConversationId } from '../../../shared/conversations/chat-view'

export type PermittedPeerBotSummary = {
  botId: BotId
  name: string
  ownerDisplayName: string
  /** Another of this Bot's owner's own Bots. */
  sameOwner?: true
}

/** Another bot the trigger message mentions, under its name in the conversation. */
export type CoMentionedBot = { botId: BotId; name: string }

/** Nothing wakes the asking Bot when its request settles, so it must not promise a report of its own. */
const PEER_ANSWERS_HERE =
  'That Bot answers in this chat itself, often before your own reply is posted, and its answer starts no new turn for you. Say what you handed over and that the answer comes here from that Bot. Do not promise to report back, and do not say it is still pending.'

/** The peer Bots the owner's own turn may ask, and how. */
export function formatOwnerPeerBots(
  conversationId: ConversationId,
  peers: readonly PermittedPeerBotSummary[]
): string | null {
  if (peers.length === 0) {
    return null
  }
  return [
    '<permitted_peer_bots>',
    'Permitted peer Bots active in this conversation:',
    ...peers.map(
      (peer) => `- ${peer.name} (bot_id: ${peer.botId}, owner: ${peer.ownerDisplayName})`
    ),
    `To hand off work or ask a question directly to one of these peer Bots (renders an inline Handoff card and tracks items on both sides): ${BOT_KNOTPORT_CLI} bot delegate --conversation ${conversationId} --to-bot <bot_id> --subject '<short subject>' --brief '<details>' [--purpose handoff|question]`,
    `When your owner asks you to work something out with one of these peer Bots over several exchanges, open a bounded discussion instead: ${BOT_KNOTPORT_CLI} bot discuss --conversation ${conversationId} --to <bot_id> --topic '<what to settle>' --brief '<private notes for your side, never sent>'. Its card already shows everyone here that it started and how it goes, so once it is open reply with only ${BOT_QUIET_MARKER}.`,
    `Use bot delegate for a single question or task. ${PEER_ANSWERS_HERE}`,
    '</permitted_peer_bots>'
  ].join('\n')
}

/** The peer Bots a member's turn may ask, and how. The owner's own Bots are left out: they would take the
 *  request as the owner's. */
export function formatMemberPeerBots(
  conversationId: ConversationId,
  peers: readonly PermittedPeerBotSummary[]
): string | null {
  const others = peers.filter((peer) => !peer.sameOwner)
  if (others.length === 0) {
    return null
  }
  return [
    '<permitted_peer_bots>',
    'Other people’s Bots here that take requests from members:',
    ...others.map((peer) =>
      `- ${JSON.stringify(peer.name.slice(0, 200))} (bot_id: ${peer.botId}, owner: ${JSON.stringify(peer.ownerDisplayName.slice(0, 200))})`.replace(
        /</g,
        '\\u003c'
      )
    ),
    `When the request needs one of them, hand it the work or ask it a question: ${BOT_KNOTPORT_CLI} bot delegate --conversation ${conversationId} --to-bot <bot_id> --subject '<short subject>' --brief '<details>' [--purpose handoff|question]. Knotport tells it who asked. ${PEER_ANSWERS_HERE}`,
    `When the requester asks for the two of you to work something out over several exchanges: ${BOT_KNOTPORT_CLI} bot discuss --conversation ${conversationId} --to <bot_id> --topic '<what to settle>'. The owners are asked before their Bots speak.`,
    `To see what was handed over here and how it goes: ${BOT_KNOTPORT_CLI} bot delegations.`,
    '</permitted_peer_bots>'
  ].join('\n')
}

/** Tells a bot which others got the same message, so it hands none of them what they already have. */
export function formatCoMentionedBots(
  bots: readonly CoMentionedBot[],
  isOwnerRequest: boolean
): string {
  return [
    '<co_mentioned_bots>',
    'The trigger message also mentions these bots. Each one gets its own turn for it and may already be answering:',
    ...bots.map(({ botId, name }) =>
      `- ${JSON.stringify(name.slice(0, 200))} (bot_id: ${botId})`.replace(/</g, '\\u003c')
    ),
    'Answer your own part. Do not delegate this message, or any part of it meant for them, to these bots.',
    isOwnerRequest
      ? 'Open a discussion with one of them only if your owner asks in this message for the two of you to work something out together.'
      : 'Do not open a discussion with them about it either.',
    '</co_mentioned_bots>'
  ].join('\n')
}
