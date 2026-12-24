// Precomputed flat slot model and deterministic height estimation for conversation transcripts.
import {
  extractMessageImageAttachments,
  extractVoiceAttachments
} from '../../../../../shared/conversations/chat-attachments'
import { chatDocumentAttachments } from '../../../../../shared/conversations/chat-document-attachments'
import type { MessageView } from '../../../../../shared/conversations/chat-view'
import { BURST_UI_FOLD_MIN_MESSAGES } from '../../../../../shared/conversations/burst-group'
import { terminalDisplayWidth } from '../../../../../shared/terminal/display-width/terminal-display-width'
import { extractMessageQuote } from '../../../components/conversations/message-actions/message-quote-model'
import { chatCalendarDayKey } from '../../../components/people/chat-date-divider'
import { collectTranscriptBursts } from './conversation-transcript-bursts'
import { continuesMessageGroup, startsMessageGroup } from './message-grouping'

export const CONVERSATION_VIRTUALIZE_MIN_ROWS = 150

const DATE_DIVIDER_ESTIMATE_PX = 56
const ANCHORED_RUNS_ESTIMATE_PX = 56
const BOTTOM_RUNS_ESTIMATE_PX = 56
// Row margin and padding around the bubble (a follower's margin is negative); only peer rows draw a name line above it.
const ROW_BASE_PX = 2
const OWN_HEADER_ROW_BASE_PX = 20
const PEER_HEADER_ROW_BASE_PX = 40
const COLUMNS_PER_LINE = 74
const LINE_HEIGHT_PX = 21
// The time and receipt take their own line once the text needs its width, or has no bubble at all.
const CORNER_META_PX = 16
const CORNER_META_COLUMNS = 14
const ROW_MIN_PX = 38
const ROW_MAX_PX = 1600
const SINGLE_IMAGE_MAX_WIDTH = 320
const SINGLE_IMAGE_MAX_HEIGHT = 260

export type ConversationTranscriptSlot =
  | {
      kind: 'date-divider'
      key: string
      iso: string
      estimatedHeight: number
    }
  | {
      kind: 'message'
      key: string
      /** The first of `parts`, when there are any. */
      message: MessageView
      /** A person's short messages sent in a row, one or more; null for any other message. */
      parts: readonly MessageView[] | null
      messageIndex: number
      showHeader: boolean
      continuesGroup: boolean
      isOwn: boolean
      isBot: boolean
      isSystem: boolean
      estimatedHeight: number
    }
  | {
      kind: 'anchored-runs'
      key: string
      triggerMessage: MessageView
      triggerMessageIndex: number
      isOwn: boolean
      estimatedHeight: number
    }
  | {
      kind: 'bottom-runs'
      key: string
      estimatedHeight: number
    }

const heightEstimateCache = new WeakMap<
  MessageView,
  { showHeader: boolean; isSystem: boolean; isOwn: boolean; height: number }
>()

export function resolveSingleImageDisplaySize(
  width: number | undefined,
  height: number | undefined
): { width: number; height: number } | null {
  if (
    typeof width !== 'number' ||
    typeof height !== 'number' ||
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  ) {
    return null
  }
  const scale = Math.min(1, SINGLE_IMAGE_MAX_WIDTH / width, SINGLE_IMAGE_MAX_HEIGHT / height)
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale))
  }
}

/** Wrapped line count, with CJK and other wide characters taking two columns. */
function estimateWrappedLines(line: string, reservedColumns = 0): number {
  // No character is wider than two columns per UTF-16 unit, so short lines skip the per-character scan.
  const columns = COLUMNS_PER_LINE - reservedColumns
  if (line.length * 2 <= columns) {
    return 1
  }
  return Math.max(1, Math.ceil(terminalDisplayWidth(line) / columns))
}

export function estimateConversationMessageHeight(
  message: MessageView,
  showHeader: boolean,
  isSystem = false,
  isOwn = false
): number {
  const cached = heightEstimateCache.get(message)
  if (
    cached &&
    cached.showHeader === showHeader &&
    cached.isSystem === isSystem &&
    cached.isOwn === isOwn
  ) {
    return cached.height
  }
  if (isSystem) {
    const height = 34
    heightEstimateCache.set(message, { showHeader, isSystem, isOwn, height })
    return height
  }

  const headerBase = isOwn ? OWN_HEADER_ROW_BASE_PX : PEER_HEADER_ROW_BASE_PX
  let height = showHeader ? headerBase : ROW_BASE_PX
  const body = message.body.trim()
  if (body.length > 0) {
    let lines = 0
    let fenceCount = 0
    let mermaidCount = 0
    const rawLines = body.split('\n')
    for (const line of rawLines) {
      if (line.startsWith('```')) {
        fenceCount += 1
        if (line.startsWith('```mermaid')) {
          mermaidCount += 1
        }
      }
      lines += estimateWrappedLines(line)
    }
    height += lines * LINE_HEIGHT_PX + 16
    if (rawLines.some((line) => estimateWrappedLines(line, CORNER_META_COLUMNS) > 1)) {
      height += CORNER_META_PX
    }
    if (fenceCount >= 2) {
      height += Math.floor(fenceCount / 2) * 32
    }
    if (mermaidCount > 0) {
      height += mermaidCount * 150
    }
  }

  if (body.length === 0) {
    height += CORNER_META_PX + 14
  }

  if (extractMessageQuote(message.metadata)) {
    height += 44
  }
  const images = extractMessageImageAttachments(message.metadata)
  if (images.length === 1) {
    const sized = resolveSingleImageDisplaySize(images[0]!.width, images[0]!.height)
    height += (sized?.height ?? 220) + 8
  } else if (images.length > 1) {
    const cols = images.length === 2 ? 2 : 3
    const rows = Math.ceil(images.length / cols)
    const tile = images.length === 2 ? 176 : 136
    height += rows * tile + 8
  }
  const voices = extractVoiceAttachments(message.metadata)
  if (voices.length > 0) {
    height += voices.length * 52
  }
  const docs = chatDocumentAttachments(message.metadata)
  if (docs.length > 0) {
    // Under words, short names share lines; on their own, each is a 60px card with a 6px gap.
    height += body.length > 0 ? Math.ceil(docs.length / 2) * 44 + 8 : docs.length * 66
  }
  const clamped = Math.min(ROW_MAX_PX, Math.max(ROW_MIN_PX, Math.round(height)))
  heightEstimateCache.set(message, { showHeader, isSystem, isOwn, height: clamped })
  return clamped
}

const BURST_BUBBLE_PADDING_PX = 16

function estimateBurstHeight(
  parts: readonly MessageView[],
  showHeader: boolean,
  isOwn: boolean
): number {
  const heights = parts.map((part, index) =>
    estimateConversationMessageHeight(part, showHeader && index === 0, false, isOwn)
  )
  if (parts.length < BURST_UI_FOLD_MIN_MESSAGES) {
    return heights.reduce((sum, height) => sum + height, 0)
  }
  const columns = parts.reduce((sum, part) => sum + terminalDisplayWidth(part.body) + 1, 0)
  const lines = Math.ceil((columns + CORNER_META_COLUMNS) / COLUMNS_PER_LINE)
  const base = !showHeader ? ROW_BASE_PX : isOwn ? OWN_HEADER_ROW_BASE_PX : PEER_HEADER_ROW_BASE_PX
  return Math.max(ROW_MIN_PX, base + BURST_BUBBLE_PADDING_PX + lines * LINE_HEIGHT_PX)
}

export function buildConversationTranscriptSlots({
  messages,
  accountId,
  isSystemMessage,
  trackedAnchorKeys,
  hasBottomRuns
}: {
  messages: readonly MessageView[]
  accountId: string
  isSystemMessage: (message: MessageView) => boolean
  trackedAnchorKeys: ReadonlySet<string>
  hasBottomRuns: boolean
}): {
  slots: ConversationTranscriptSlot[]
  slotIndexByMessageId: Map<string, number>
} {
  const slots: ConversationTranscriptSlot[] = []
  const slotIndexByMessageId = new Map<string, number>()
  const bursts = collectTranscriptBursts(messages, isSystemMessage)

  for (let index = 0; index < messages.length; index += 1) {
    const message = messages[index]!
    const prev = index > 0 ? messages[index - 1]! : null
    const prevDay = prev ? chatCalendarDayKey(prev.createdAt) : ''
    const currDay = chatCalendarDayKey(message.createdAt)
    const showDateDivider = currDay !== '' && currDay !== prevDay
    if (showDateDivider) {
      slots.push({
        kind: 'date-divider',
        key: `day:${currDay}:${message.clientId}`,
        iso: message.createdAt,
        estimatedHeight: DATE_DIVIDER_ESTIMATE_PX
      })
    }

    const isSystem = isSystemMessage(message)
    const isBot = !isSystem && message.senderKind === 'bot'
    const isOwn = !isSystem && !isBot && message.senderId === accountId
    const showHeader = !isSystem && startsMessageGroup(prev, message, isSystemMessage)
    const parts = bursts.get(message.clientId) ?? null
    const shown = parts ?? [message]
    const continuesGroup =
      !isSystem &&
      continuesMessageGroup(shown.at(-1)!, messages[index + shown.length], isSystemMessage)

    const msgSlotIndex = slots.length
    for (const part of shown) {
      slotIndexByMessageId.set(part.clientId, msgSlotIndex)
      if (part.serverId) {
        slotIndexByMessageId.set(part.serverId, msgSlotIndex)
      }
    }
    slots.push({
      kind: 'message',
      key: `msg:${message.clientId}`,
      message,
      parts,
      messageIndex: index,
      showHeader,
      continuesGroup,
      isOwn,
      isBot,
      isSystem,
      estimatedHeight:
        parts && parts.length > 1
          ? estimateBurstHeight(parts, showHeader, isOwn)
          : estimateConversationMessageHeight(message, showHeader, isSystem, isOwn)
    })

    // A Bot reads the whole burst, so its progress goes below the last message of it.
    index += shown.length - 1
    for (const part of isSystem ? [] : shown) {
      if (trackedAnchorKeys.has(part.clientId)) {
        slots.push({
          kind: 'anchored-runs',
          key: `anchor:${part.clientId}`,
          triggerMessage: part,
          triggerMessageIndex: index,
          isOwn,
          estimatedHeight: ANCHORED_RUNS_ESTIMATE_PX
        })
      }
    }
  }

  if (hasBottomRuns) {
    slots.push({
      kind: 'bottom-runs',
      key: 'bottom-runs',
      estimatedHeight: BOTTOM_RUNS_ESTIMATE_PX
    })
  }

  return { slots, slotIndexByMessageId }
}
