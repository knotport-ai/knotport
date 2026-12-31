import { voiceMessageIsEntering } from '@/components/voice/use-voice-message-entrance'
import type { NativeChatTranscriptSlot } from '../../conversation/slots/native-chat-transcript-slots'
import { nativeChatProseToMarkdown } from '../../../../../../shared/native-chat/transcript/row-content/native-chat-prose'
// Keep estimates arithmetic over cached metrics; per-measurement block scans would traverse the whole transcript.

import { NATIVE_CHAT_TURN_DIFF_FILE_LIMIT } from '../../../../../../shared/native-chat/tools/native-chat-turn-diffs'
import { agentMessageIsCompact } from '../../../../../../shared/agent-session/view/messages/agent-message-presentation'
import type { NativeChatMessage } from '../../../../../../shared/native-chat/native-chat-types'
import { withoutSentImagePromptMarkers } from '../../../../../../shared/native-chat/transcript/images/native-chat-sent-image-prompt-markers'
import { deriveNativeChatRowContent } from '../../../../../../shared/native-chat/transcript/row-content/native-chat-row-content'
import {
  NATIVE_CHAT_USER_MESSAGE_FOLDED_PX,
  nativeChatUserMessageFolds
} from '../../../../../../shared/native-chat/transcript/folding/native-chat-user-message-fold'
import { shownRowCount } from '../../../../../../shared/list-overflow'

export type NativeChatRowContentMetrics = {
  role: NativeChatMessage['role']
  compactAgentMessage?: boolean
  /** Wrapped display lines of prose, not source lines. */
  textLines: number
  /** A user prompt long enough to mount folded behind "Show full message". */
  userFolds: boolean
  imageCount: number
  toolCount: number
  /** One closed summary row per subagent group; its rows exist only once opened. */
  subagentGroupCount: number
  backgroundTaskCount: number
}

export type NativeChatRowChromeMetrics = {
  hasReceipt: boolean
  hasStatus: boolean
  hasTurnDiff: boolean
  turnDiffFileCount?: number
  hasOpenedPullRequests?: boolean
  /** Folded prose/tools paint only a roster and must not reserve their expanded height. */
  folded?: boolean
}

export type NativeChatRowTypography = {
  lineHeightPx: number
  charsPerLine: number
  /** Spacing and controls relative to the default; bounded separately from message text. */
  spacingScale: number
  /** No pointer hovers here (touch), so every reply keeps its action row in flow; elsewhere only
   *  the latest does and earlier ones show theirs over the gap below. */
  noHover?: boolean
  /** Runs start open on every step, as the reader's step density asks. */
  everyStep?: boolean
}
export const DEFAULT_ROW_TYPOGRAPHY: NativeChatRowTypography = {
  lineHeightPx: 22,
  charsPerLine: 96,
  spacingScale: 1
}
const PROSE_MIN_LINES = 1
/** The bubble's padding; its hover-only copy and time row takes no height where a pointer hovers. */
const USER_BUBBLE_CHROME_PX = 20
/** That row in flow where nothing hovers: its 24px buttons and the 2px gap above them. */
const USER_META_ROW_PX = 26
const USER_FOLD_TOGGLE_PX = 24
const IMAGE_STRIP_PX = 88
/** A run of steps, or a lone thought, is one line (`min-h-6`) until opened; opening remeasures it. */
const RUN_LINE_PX = 24
/** Above an open run's first step (`pt-1.5`), and one step with the gap under it (`min-h-6.5`, `pb-0.5`). */
const RUN_STEPS_TOP_PX = 6
const RUN_STEP_PX = 28
/** A message between agents is one status row until opened. */
const COMPACT_AGENT_MESSAGE_PX = 24
const SUBAGENT_ROW_PX = 32
export const NATIVE_CHAT_SUBAGENT_HEAD_PX = SUBAGENT_ROW_PX
const STATUS_ROW_PX = 28
/** A turn's "Worked for" bar (`min-h-6`). */
const TURN_BAR_PX = 24
const TURN_DIFF_PX = 28
const RECEIPT_PX = 56
/** The response's action row under its words (`h-5`). */
const AGENT_CONTROLS_PX = 20
const ROW_MIN_PX = 24
/** The gap between blocks (`gap-4`). Charge it inside a row only; the virtualizer owns inter-row
 *  gaps, which would otherwise compound drift. */
export const NATIVE_CHAT_ROW_GAP_PX = 16
// Cap estimates to keep scrolling usable; mounted measurements may legitimately exceed this limit.
const ROW_MAX_PX = 1600

export function estimateNativeChatTextLines(
  markdown: string,
  charsPerLine = DEFAULT_ROW_TYPOGRAPHY.charsPerLine,
  maxLines = Number.POSITIVE_INFINITY
): number {
  if (markdown.length === 0) {
    return 0
  }
  let lines = 0
  let lineStart = 0
  const length = Math.min(markdown.length, Math.ceil(maxLines * Math.max(1, charsPerLine)))
  for (let index = 0; index <= length; index += 1) {
    if (index === length || markdown.charCodeAt(index) === 10) {
      const length = index - lineStart
      lines += Math.max(PROSE_MIN_LINES, Math.ceil(length / charsPerLine))
      lineStart = index + 1
      if (lines >= maxLines) {
        return maxLines
      }
    }
  }
  return lines
}

const metricsCache = new WeakMap<
  NativeChatMessage,
  {
    charsPerLine: number
    maxLines: number
    truncated: boolean
    metrics: NativeChatRowContentMetrics
  }
>()

/** Cache per message identity so streaming and line-height changes reuse wrapped line counts. */
export function nativeChatRowContentMetrics(
  message: NativeChatMessage,
  typography = DEFAULT_ROW_TYPOGRAPHY
): NativeChatRowContentMetrics {
  const maxLines = Math.ceil(ROW_MAX_PX / typography.lineHeightPx)
  const cached = metricsCache.get(message)
  if (
    cached?.charsPerLine === typography.charsPerLine &&
    (!cached.truncated || cached.maxLines === maxLines || cached.metrics.textLines >= maxLines)
  ) {
    return cached.metrics
  }
  const content = deriveNativeChatRowContent(withoutSentImagePromptMarkers(message))
  const scanLimit = Math.ceil(maxLines * Math.max(1, typography.charsPerLine))
  const charBudget = Math.max(601, scanLimit)
  const markdown = nativeChatProseToMarkdown(content.prose, charBudget)
  const textLines = estimateNativeChatTextLines(markdown, typography.charsPerLine, maxLines)
  // Surrogate-safe slicing can stop 1 code unit shy of charBudget; any limit hit means more text may follow.
  const truncated =
    textLines >= maxLines || markdown.length >= scanLimit || markdown.length >= charBudget - 1
  const metrics: NativeChatRowContentMetrics = {
    role: message.role,
    compactAgentMessage: agentMessageIsCompact(message),
    textLines,
    userFolds: message.role === 'user' && nativeChatUserMessageFolds(markdown),
    imageCount: content.prose.filter((block) => block.type === 'image-ref').length,
    toolCount: content.tools.length,
    subagentGroupCount: content.subagentGroups.length,
    backgroundTaskCount: content.backgroundTasks.length
  }
  metricsCache.set(message, {
    charsPerLine: typography.charsPerLine,
    maxLines,
    truncated,
    metrics
  })
  return metrics
}

/** A work run shows the lead text over its one line, or over every step where runs start open. */
export function nativeChatWorkRunContentMetrics(
  head: NativeChatRowContentMetrics,
  headIsLead: boolean,
  steps = 1
): NativeChatRowContentMetrics {
  return {
    role: 'assistant',
    textLines: headIsLead ? head.textLines : 0,
    userFolds: false,
    imageCount: headIsLead ? head.imageCount : 0,
    toolCount: Math.max(1, steps),
    subagentGroupCount: 0,
    backgroundTaskCount: 0
  }
}

/** A strip of updates is one row, in the room a lone update's line takes, so becoming one moves nothing.
 *  `underBar`: it draws its turn's bar above itself. */
export function nativeChatUpdateStripHeight(
  underBar: boolean,
  typography = DEFAULT_ROW_TYPOGRAPHY
): number {
  const strip = COMPACT_AGENT_MESSAGE_PX * typography.spacingScale
  return underBar ? strip + TURN_BAR_PX * typography.spacingScale + NATIVE_CHAT_ROW_GAP_PX : strip
}

/** A row estimate with its response's action row under it. */
export function nativeChatRowHeightWithControls(
  estimatedHeight: number,
  typography = DEFAULT_ROW_TYPOGRAPHY
): number {
  return Math.min(ROW_MAX_PX, estimatedHeight + AGENT_CONTROLS_PX * typography.spacingScale)
}

/** Whether the row draws work (thoughts, tool runs, subagent or task rows) and no words or images. */
export function nativeChatMetricsDrawOnlyWork(metrics: NativeChatRowContentMetrics): boolean {
  return (
    metrics.role === 'reasoning' || (!nativeChatMetricsDrawProse(metrics) && drawsWork(metrics))
  )
}

/** Whether the row's last drawn part is work: an assistant row draws its tool run after its words,
 *  and the journal writes task and subagent rows as system rows. */
export function nativeChatMetricsEndOnWork(metrics: NativeChatRowContentMetrics): boolean {
  return (
    metrics.role === 'reasoning' ||
    ((metrics.role === 'assistant' || metrics.role === 'system') && drawsWork(metrics))
  )
}

export function nativeChatMetricsDrawProse(metrics: NativeChatRowContentMetrics): boolean {
  return metrics.role !== 'reasoning' && (metrics.textLines > 0 || metrics.imageCount > 0)
}

function drawsWork(metrics: NativeChatRowContentMetrics): boolean {
  return metrics.toolCount + metrics.subagentGroupCount + metrics.backgroundTaskCount > 0
}

export function estimateNativeChatRowHeight(
  content: NativeChatRowContentMetrics,
  chrome: NativeChatRowChromeMetrics,
  typography = DEFAULT_ROW_TYPOGRAPHY
): number {
  const scale = typography.spacingScale
  let partCount = 0
  let height = 0
  if (chrome.hasReceipt) {
    height = RECEIPT_PX * scale
    partCount = 1
  } else if (chrome.folded === true) {
    // A folded row still draws the subagent and task rows it keeps.
    height = (content.subagentGroupCount + content.backgroundTaskCount) * STATUS_ROW_PX * scale
    partCount = height > 0 ? 1 : 0
  } else if (content.compactAgentMessage) {
    height = COMPACT_AGENT_MESSAGE_PX * scale
    partCount = 1
  } else {
    height =
      content.role === 'reasoning'
        ? content.textLines > 0
          ? RUN_LINE_PX * scale
          : 0
        : content.userFolds
          ? (NATIVE_CHAT_USER_MESSAGE_FOLDED_PX + USER_FOLD_TOGGLE_PX) * scale
          : content.textLines * typography.lineHeightPx
    if (content.role === 'user' && content.textLines > 0) {
      height += (USER_BUBBLE_CHROME_PX + (typography.noHover ? USER_META_ROW_PX : 0)) * scale
    }
    if (content.imageCount > 0) {
      height += IMAGE_STRIP_PX * scale
    }
    if (content.toolCount > 0) {
      if (nativeChatMetricsDrawProse(content)) {
        height += NATIVE_CHAT_ROW_GAP_PX * scale
      }
      height += RUN_LINE_PX * scale
      if (typography.everyStep) {
        height += (RUN_STEPS_TOP_PX + content.toolCount * RUN_STEP_PX) * scale
      }
    }
    height += (content.subagentGroupCount + content.backgroundTaskCount) * STATUS_ROW_PX * scale
    partCount = height > 0 ? 1 : 0
  }
  if (chrome.hasStatus) {
    height += TURN_BAR_PX * scale
    partCount += 1
  }
  if (chrome.hasTurnDiff) {
    const files = chrome.turnDiffFileCount ?? 0
    const shownFiles = shownRowCount(files, NATIVE_CHAT_TURN_DIFF_FILE_LIMIT)
    height += TURN_DIFF_PX * scale * (1 + shownFiles + (shownFiles < files ? 1 : 0))
    partCount += 1
  }
  if (chrome.hasOpenedPullRequests) {
    // One status row, however many it lists once opened.
    height += STATUS_ROW_PX * scale
    partCount += 1
  }
  height += Math.max(0, partCount - 1) * NATIVE_CHAT_ROW_GAP_PX
  return Math.min(ROW_MAX_PX, Math.max(ROW_MIN_PX, height))
}

export function estimatedNativeChatVirtualRowHeight(
  slot: NativeChatTranscriptSlot | undefined
): number {
  if (
    slot?.kind === 'message' &&
    slot.message.voice &&
    voiceMessageIsEntering(slot.message.voice.id)
  ) {
    return 1
  }
  return slot?.estimatedHeight ?? 48
}

/** Whether a slot is a line of folded updates, which grows by all of them when an answer opens it. */
export function nativeChatSlotHoldsUpdates(slot: NativeChatTranscriptSlot | undefined): boolean {
  return slot?.kind === 'message' && slot.updates !== undefined
}
