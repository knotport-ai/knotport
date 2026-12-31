// One timeline item per prompt, reply and decision an agent or bot chat draws, oldest first. Tool
// steps, folded work and grouped updates get none, save a question answered among those updates.
import {
  assistantReplyProse,
  isHumanRequestMessage,
  nativeChatUserMessagePreview
} from '../../../../../../shared/agent-session/view/messages/agent-session-conversation-outline'
import { quietBotAnswer } from '../../../../../../shared/bot-quiet-result'
import type { NativeChatMessage } from '../../../../../../shared/native-chat/native-chat-types'
import type { NativeChatResolvedPrompt } from '../../../../../../shared/native-chat/input/questions/native-chat-resolution-receipt'
import { deriveNativeChatRowContent } from '../../../../../../shared/native-chat/transcript/row-content/native-chat-row-content'
import type {
  NativeChatMessageSlot,
  NativeChatTranscriptSlot
} from '../../conversation/slots/native-chat-transcript-slots'
import type { NativeChatJumpItem } from '../navigation/use-native-chat-history-jump'
import type { TimelineItem } from './timeline-item'

/** A user message older than the loaded window, oldest first. */
export type NativeChatTimelineOutlineEntry = {
  id: string
  text: string
  hasImages: boolean
  /** The host's preview of the agent's reply. */
  reply?: string
  /** On a prompt that did not open its turn: the message that did. */
  turnKey?: string
  /** A person wrote it, by the host's word; an older host says nothing. */
  humanRequest?: boolean
}

export type NativeChatTimelineSenders = {
  you: string
  /** The bot whose chat this is, else the agent. */
  agent: string
  /** Someone else who wrote here: from a connected app, or on a paired computer. */
  other: (message: NativeChatMessage) => { key: string; name: string } | null
  imageOnly: string
  empty: string
}

export const YOU_SENDER_KEY = 'you'
export const AGENT_SENDER_KEY = 'agent'

const promptText = (prompt: NativeChatResolvedPrompt): string =>
  prompt.kind === 'question'
    ? prompt.question || (prompt.questions?.[0]?.question ?? '')
    : prompt.displayName || prompt.title

const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim()

export function nativeChatTimelineItems(
  slots: readonly NativeChatTranscriptSlot[],
  senders: NativeChatTimelineSenders,
  { botChat, awaitingInput }: { botChat: boolean; awaitingInput: boolean }
): TimelineItem[] {
  const items: TimelineItem[] = []
  slots.forEach((slot, slotIndex) => {
    if (slot.kind !== 'message') {
      return
    }
    if (slot.drawsMessage && slot.updates) {
      for (const update of slot.updates) {
        const answered = answeredItem(update, slotIndex, senders)
        if (answered) {
          items.push({ ...answered, inUpdates: true })
        }
      }
      return
    }
    const item = slotItem(slot, slotIndex, senders, botChat)
    if (item) {
      items.push(item)
    }
  })
  const newest = items.at(-1)
  if (awaitingInput && newest && !newest.decision && newest.senderKey === AGENT_SENDER_KEY) {
    items[items.length - 1] = { ...newest, decision: 'open' }
  }
  return items
}

const placeOf = (message: NativeChatMessage, slotIndex: number) => ({
  id: message.id,
  rowId: message.id,
  slotIndex,
  timestamp: message.timestamp
})

/** A question the reader answered: a settled decision, on its own row or among other updates. */
function answeredItem(
  message: NativeChatMessage,
  slotIndex: number,
  senders: NativeChatTimelineSenders
): TimelineItem | null {
  if (!message.answeredAsks) {
    return null
  }
  return {
    ...placeOf(message, slotIndex),
    senderKey: AGENT_SENDER_KEY,
    senderName: senders.agent,
    text: message.answeredAsks.map(({ question }) => question).join(' ') || senders.empty,
    decision: 'settled'
  }
}

function slotItem(
  slot: NativeChatMessageSlot,
  slotIndex: number,
  senders: NativeChatTimelineSenders,
  botChat: boolean
): TimelineItem | null {
  const { message, receipt, needsYou } = slot
  const place = placeOf(message, slotIndex)
  const agent = { ...place, senderKey: AGENT_SENDER_KEY, senderName: senders.agent }
  if (!slot.drawsMessage) {
    return null
  }
  if (needsYou) {
    const text = oneLine(needsYou.map(({ question }) => question).join(' '))
    return { ...agent, text: text || senders.empty, decision: 'open' }
  }
  const answered = answeredItem(message, slotIndex, senders)
  if (answered) {
    return answered
  }
  if (receipt) {
    return {
      ...agent,
      text: oneLine(promptText(receipt)) || senders.empty,
      decision: receipt.resolution.state === 'pending' ? 'open' : 'settled'
    }
  }
  if (message.role === 'user') {
    return userItem(message, place, senders)
  }
  if (message.role !== 'assistant' || slot.folded) {
    return null
  }
  const { hasImages } = deriveNativeChatRowContent(message.blocks)
  const prose = assistantReplyProse(message.blocks)
  const text = botChat
    ? quietBotAnswer(prose, {
        botAnswer: true,
        streaming: slot.activeTurnIsWorking,
        inAutomationTurn: slot.inAutomationTurn === true,
        inActingTurn: slot.inActingTurn === true
      }).words.trim()
    : prose
  if (!text && !hasImages) {
    return null
  }
  return {
    ...agent,
    text: text || senders.imageOnly,
    readSearchText: () => deriveNativeChatRowContent(message.blocks).markdown,
    hasFile: hasImages || slot.turnDiff !== undefined
  }
}

function userItem(
  message: NativeChatMessage,
  place: Pick<TimelineItem, 'id' | 'rowId' | 'slotIndex' | 'timestamp'>,
  senders: NativeChatTimelineSenders
): TimelineItem | null {
  // Knotport's own notes, other agents' mail and withdrawn sends are nobody's message here.
  if (
    message.knotportNotice !== undefined ||
    message.from !== undefined ||
    message.stoppedBeforeStart === true
  ) {
    return null
  }
  const run = message.automationRun
  // A run's tick names its automation, never the prompt as if the owner wrote it.
  const preview = run
    ? { text: run.automation.name, imageCount: 0 }
    : nativeChatUserMessagePreview(message)
  const hasImages = preview.imageCount > 0
  const other = run ? null : senders.other(message)
  return {
    ...place,
    senderKey: other?.key ?? YOU_SENDER_KEY,
    senderName: other?.name ?? senders.you,
    text: preview.text || (hasImages ? senders.imageOnly : senders.empty),
    readSearchText: () => deriveNativeChatRowContent(message.blocks).markdown,
    hasFile: hasImages,
    humanRequest: isHumanRequestMessage(message)
  }
}

/** A reply that is not loaded: its own message is not known yet, only the prompt that opened its turn. */
const unloadedReplyId = (promptId: string): string => `${promptId}:reply`

/** Where a jump finds each message. A reply picked before its history was loaded is found once its
 *  prompt is, at the turn's last words, or at the prompt if the chat draws none. */
export function nativeChatTimelineJumpItems(
  items: readonly TimelineItem[],
  slots: readonly NativeChatTranscriptSlot[]
): NativeChatJumpItem[] {
  const jumps = items.map(({ rowId, slotIndex }): NativeChatJumpItem => ({ id: rowId, slotIndex }))
  const answered = new Set<string>()
  // Newest first: the outline previews a turn's last words.
  for (const item of items.toReversed()) {
    const slot = item.slotIndex === null ? undefined : slots[item.slotIndex]
    if (slot?.kind !== 'message' || slot.turnKey === undefined || answered.has(slot.turnKey)) {
      continue
    }
    const { message, receipt, needsYou, turnKey } = slot
    const speaks =
      message.role === 'assistant' && !receipt && !needsYou && assistantReplyProse(message.blocks)
    if (speaks || message.id === turnKey) {
      answered.add(turnKey)
      jumps.push({ id: unloadedReplyId(turnKey), slotIndex: item.slotIndex, landsOn: item.rowId })
    }
  }
  return jumps
}

/** Puts history the client has not loaded before what it has: each prompt, and its turn's reply. */
export function withUnloadedTimeline(
  outline: readonly NativeChatTimelineOutlineEntry[] | null,
  loaded: readonly TimelineItem[],
  senders: Pick<NativeChatTimelineSenders, 'you' | 'agent' | 'imageOnly' | 'empty'>
): readonly TimelineItem[] {
  if (!outline || outline.length === 0) {
    return loaded
  }
  const loadedIds = new Set(loaded.map((item) => item.id))
  const unloaded: TimelineItem[] = []
  for (const entry of outline) {
    if (loadedIds.has(entry.id)) {
      continue
    }
    const place = (id: string) => ({ id, rowId: id, slotIndex: null, timestamp: null })
    unloaded.push({
      ...place(entry.id),
      senderKey: YOU_SENDER_KEY,
      senderName: senders.you,
      text: entry.text || (entry.hasImages ? senders.imageOnly : senders.empty),
      hasFile: entry.hasImages,
      humanRequest: entry.humanRequest === true
    })
    // A turn's reply rides on the prompt that opened it.
    if (entry.reply && entry.turnKey === undefined) {
      unloaded.push({
        ...place(unloadedReplyId(entry.id)),
        senderKey: AGENT_SENDER_KEY,
        senderName: senders.agent,
        text: entry.reply
      })
    }
  }
  return unloaded.length === 0 ? loaded : [...unloaded, ...loaded]
}
