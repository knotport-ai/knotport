import { useContext, useMemo } from 'react'
import { cn } from '@/lib/class-names'
import { FadeText } from '@/components/ui/fade-text'
import { recomputeOn } from '@/lib/recompute-on'
import { useTranslate } from '@/i18n/use-translate'
import { NATIVE_CHAT_TOOL_ACTIVITY_COPY } from '../../../../../../shared/native-chat/tools/native-chat-tool-activity'
import { pairToolBlocks } from '../../../../../../shared/native-chat/tools/native-chat-tool-pairs'
import type { NativeChatToolRunHeader } from '../../../../../../shared/native-chat/tools/native-chat-tool-run-header'
import { NativeChatTranscriptScrollContext } from '../../viewport/scroll/native-chat-transcript-scroll-context'
import { NativeChatStepChevron } from '../lines/NativeChatStepChevron'
import { NativeChatToolRunIcon } from '../lines/NativeChatToolIcon'
import { NATIVE_CHAT_RUN_ROW_CLASS } from '../lines/native-chat-step-row-classes'
import { NativeChatRunToggleContext } from './native-chat-run-toggle-context'
import { NativeChatToolRunCallCounts } from './NativeChatToolRunCallCounts'
import { nativeChatLatestCallText, nativeChatToolRunSentence } from './native-chat-tool-run-label'

/** A run's one line: what it did, or while it runs what it does and the call it is on. It keeps its
 *  place and shape from the first call to the last, and opens to the steps. */
export function NativeChatToolRunHeadRow({
  header,
  live,
  open,
  onOpenChange,
  rowId
}: {
  header: NativeChatToolRunHeader
  live: boolean
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The row's message id, by which a run the reader opened is remembered as the turn ends. */
  rowId?: string
}): React.JSX.Element {
  const t = useTranslate()
  const transcriptScroll = useContext(NativeChatTranscriptScrollContext)
  const onToggled = useContext(NativeChatRunToggleContext)
  const { work, callCount } = header
  // Its words read translate(), so key it on `t`.
  const sentence = recomputeOn([t], () => nativeChatToolRunSentence(work, { live }))
  const latest = useMemo(
    () => (live ? pairToolBlocks(work).findLast(({ call }) => call !== undefined) : undefined),
    [live, work]
  )
  const latestText = latest?.call ? nativeChatLatestCallText(latest.call, latest.result) : null
  // Only thoughts, or only results whose calls stand elsewhere.
  const uncounted =
    work.length > 0
      ? t('components.native-chat.tool.result', NATIVE_CHAT_TOOL_ACTIVITY_COPY.result)
      : live
        ? t('components.native-chat.status.thinking', 'Thinking')
        : t('components.native-chat.thought', 'Thought')
  return (
    <button
      type="button"
      onClick={() => {
        if (!open && !live) {
          transcriptScroll?.readerLeavesEnd()
        }
        onOpenChange(!open)
        if (rowId !== undefined) {
          onToggled?.(rowId, !open)
        }
      }}
      className={cn(NATIVE_CHAT_RUN_ROW_CLASS, 'flex-1 hover:text-chat-process-strong')}
      aria-expanded={open}
      aria-live="polite"
      data-native-chat-tool-run-state={live ? 'live' : 'settled'}
    >
      <NativeChatToolRunIcon
        iconName={work.length > 0 ? (header.iconName ?? 'wrench') : 'brain'}
        className="size-4"
      />
      <FadeText
        withTooltip
        tooltipAlign="start"
        className={cn(latestText && 'max-w-[72%] shrink-0')}
      >
        {callCount > 0 ? (sentence ?? uncounted) : uncounted}
      </FadeText>
      {live ? null : (
        <NativeChatToolRunCallCounts
          failed={header.failedCallCount}
          interrupted={header.interruptedCallCount}
        />
      )}
      {latestText ? (
        <FadeText withTooltip tooltipAlign="start" className="ml-0.5 text-chat-process-faint">
          {latestText}
        </FadeText>
      ) : null}
      <span className="ml-auto flex shrink-0 items-center">
        <NativeChatStepChevron open={open} restsHidden />
      </span>
    </button>
  )
}
