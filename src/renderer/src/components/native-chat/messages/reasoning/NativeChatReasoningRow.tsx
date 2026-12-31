import { useContext } from 'react'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { FadeText } from '@/components/ui/fade-text'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import type { NativeChatMessage } from '../../../../../../shared/native-chat/native-chat-types'
import {
  nativeChatPauseHeadline,
  nativeChatReasoningDisclosureKey,
  nativeChatReasoningSummary
} from '../../../../../../shared/native-chat/transcript/row-content/native-chat-reasoning-row'
import { deriveNativeChatRowContent } from '../../../../../../shared/native-chat/transcript/row-content/native-chat-row-content'
import { NativeChatReasoningBody } from './NativeChatReasoningBody'
import { nativeChatThoughtLabel } from './native-chat-thought-label'
import { NativeChatRunToggleContext } from '../../tools/runs/native-chat-run-toggle-context'
import { NativeChatToolRunWindowContext } from '../../tools/runs/native-chat-tool-run-window-context'
import { NativeChatToolRunIcon } from '../../tools/lines/NativeChatToolIcon'
import { NativeChatStepChevron } from '../../tools/lines/NativeChatStepChevron'
import {
  NATIVE_CHAT_RUN_ROW_CLASS,
  NATIVE_CHAT_STEP_DETAIL_CLASS,
  NATIVE_CHAT_STEP_OPENED_CLASS,
  NATIVE_CHAT_STEP_OPENS_CLASS,
  NATIVE_CHAT_STEP_ROW_CLASS
} from '../../tools/lines/native-chat-step-row-classes'
import { useNativeChatMergedDisclosure } from '../disclosure/use-native-chat-merged-disclosure'
import {
  NativeChatReplyRevealsContext,
  useNativeChatHeldReveals
} from '../../markdown/native-chat-reply-reveals'

const NO_MERGED_KEYS: readonly string[] = []
const NO_EARLIER_THOUGHTS: readonly NativeChatMessage[] = []

/** A thought as one line saying how long it took, opening to its whole text. Thoughts that follow each
 *  other share the line. Without readable words it draws nothing. */
export function NativeChatReasoningRow({
  message,
  markdown: newestMarkdown,
  earlier = NO_EARLIER_THOUGHTS,
  turnIsWorking = false,
  asStep = false
}: {
  /** The thought, or the newest of those the line stands for. */
  message: Pick<NativeChatMessage, 'id' | 'state' | 'journalRevision'> &
    Partial<Pick<NativeChatMessage, 'timestamp' | 'completedAt'>>
  markdown: string
  /** The thoughts right before it, oldest first, with nothing between them. */
  earlier?: readonly NativeChatMessage[]
  /** The row's own turn (or subagent) is still running; an open row there has not ended. */
  turnIsWorking?: boolean
  /** One step of an opened run, standing on the steps' columns rather than the run's. */
  asStep?: boolean
}): React.JSX.Element | null {
  const t = useTranslate()
  // Keyed by the first, so it stays open as more arrive; one opened on its own opens the line it joins.
  const disclosureKey = nativeChatReasoningDisclosureKey(earlier[0]?.id ?? message.id)
  const disclosure = useNativeChatMergedDisclosure(
    disclosureKey,
    earlier.length > 0
      ? [...earlier.slice(1), message].map(({ id }) => nativeChatReasoningDisclosureKey(id))
      : NO_MERGED_KEYS
  )
  const onToggled = useContext(NativeChatRunToggleContext)
  const setOpen = (next: boolean): void => {
    disclosure.setOpen(next)
    // Closing speaks for each: one may have been opened before it joined the line.
    for (const { id } of next ? [message] : [...earlier, message]) {
      onToggled?.(id, next, nativeChatReasoningDisclosureKey(id))
    }
  }
  // Held outside the collapsible body, so collapsing and reopening a streaming thought resumes its reveal.
  const heldReveals = useNativeChatHeldReveals(disclosureKey)
  const { findActive } = useContext(NativeChatToolRunWindowContext)
  const texts = [
    ...earlier.map(({ blocks }) => deriveNativeChatRowContent(blocks).markdown),
    newestMarkdown
  ].filter((text) => text.trim() !== '')
  const markdown = texts.join('\n\n')
  if (nativeChatReasoningSummary(markdown) === null) {
    return null
  }
  const thinking = turnIsWorking && message.state !== 'completed'
  const headline = nativeChatPauseHeadline(
    [
      ...earlier,
      {
        state: message.state,
        completedAt: message.completedAt,
        timestamp: message.timestamp ?? null
      }
    ],
    { live: turnIsWorking }
  )

  const label = nativeChatThoughtLabel(headline, t)
  // Find reads what is drawn, so while it looks the line also says what each thought was about.
  const line = findActive
    ? [label, ...texts.map(nativeChatReasoningSummary)].filter(Boolean).join(' · ')
    : label

  return (
    <Collapsible open={disclosure.open} onOpenChange={setOpen}>
      <CollapsibleTrigger asChild>
        <button
          type="button"
          data-native-chat-thought=""
          className={cn(
            asStep ? NATIVE_CHAT_STEP_ROW_CLASS : NATIVE_CHAT_RUN_ROW_CLASS,
            asStep ? NATIVE_CHAT_STEP_OPENS_CLASS : 'hover:text-chat-process-strong',
            'text-chat-process-faint',
            asStep && disclosure.open && NATIVE_CHAT_STEP_OPENED_CLASS
          )}
        >
          <NativeChatToolRunIcon iconName="brain" className={asStep ? undefined : 'size-4'} />
          <FadeText withTooltip tooltipAlign="start" className="tabular-nums">
            {thinking ? t('components.native-chat.status.thinking', 'Thinking') : line}
          </FadeText>
          <span className="ml-auto flex shrink-0 items-center">
            <NativeChatStepChevron open={disclosure.open} restsHidden={!asStep} />
          </span>
        </button>
      </CollapsibleTrigger>
      <CollapsibleContent animation="height">
        <NativeChatReplyRevealsContext.Provider value={heldReveals}>
          <NativeChatReasoningBody
            rowKey={disclosureKey}
            markdown={markdown}
            streaming={thinking}
            savedRevision={
              // A save of any of them is a save of the whole.
              earlier.length > 0
                ? [...earlier, message].reduce((sum, row) => sum + (row.journalRevision ?? 0), 0)
                : message.journalRevision
            }
            className={cn('pt-1 pb-2', asStep ? NATIVE_CHAT_STEP_DETAIL_CLASS : 'ml-5.5')}
          />
        </NativeChatReplyRevealsContext.Provider>
      </CollapsibleContent>
    </Collapsible>
  )
}
