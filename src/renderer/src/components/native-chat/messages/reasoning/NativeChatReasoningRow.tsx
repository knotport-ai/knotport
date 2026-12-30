import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { FadeText } from '@/components/ui/fade-text'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import type { NativeChatMessage } from '../../../../../../shared/native-chat/native-chat-types'
import {
  nativeChatReasoningDisclosureKey,
  nativeChatReasoningSummary
} from '../../../../../../shared/native-chat/transcript/row-content/native-chat-reasoning-row'
import { NativeChatReasoningBody } from './NativeChatReasoningBody'
import { NativeChatToolRunIcon } from '../../tools/lines/NativeChatToolIcon'
import { NativeChatStepChevron } from '../../tools/lines/NativeChatStepChevron'
import {
  NATIVE_CHAT_RUN_ROW_CLASS,
  NATIVE_CHAT_STEP_DETAIL_CLASS,
  NATIVE_CHAT_STEP_OPENED_CLASS,
  NATIVE_CHAT_STEP_OPENS_CLASS,
  NATIVE_CHAT_STEP_ROW_CLASS
} from '../../tools/lines/native-chat-step-row-classes'
import { useNativeChatDisclosure } from '../disclosure/native-chat-disclosure-store'
import {
  NativeChatReplyRevealsContext,
  useNativeChatHeldReveals
} from '../../markdown/native-chat-reply-reveals'

/** A thought as one line, opening to its whole text. One without readable words draws nothing. */
export function NativeChatReasoningRow({
  message,
  markdown,
  turnIsWorking = false,
  asStep = false
}: {
  message: Pick<NativeChatMessage, 'id' | 'state' | 'journalRevision'>
  markdown: string
  /** The row's own turn (or subagent) is still running; an open row there has not ended. */
  turnIsWorking?: boolean
  /** One step of an opened run, standing on the steps' columns rather than the run's. */
  asStep?: boolean
}): React.JSX.Element | null {
  const t = useTranslate()
  const disclosureKey = nativeChatReasoningDisclosureKey(message.id)
  const disclosure = useNativeChatDisclosure(disclosureKey, false)
  // Held outside the collapsible body, so collapsing and reopening a streaming thought resumes its reveal.
  const heldReveals = useNativeChatHeldReveals(disclosureKey)
  const summary = nativeChatReasoningSummary(markdown)
  if (summary === null) {
    return null
  }
  const thinking = turnIsWorking && message.state !== 'completed'

  return (
    <Collapsible open={disclosure.open} onOpenChange={disclosure.setOpen}>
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
          <FadeText
            withTooltip
            tooltipContent={thinking ? undefined : summary}
            tooltipAlign="start"
          >
            {thinking ? (
              t('components.native-chat.status.thinking', 'Thinking')
            ) : (
              <>
                <span className="sr-only">
                  {t('components.native-chat.reasoning', 'Reasoning')}:{' '}
                </span>
                {summary}
              </>
            )}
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
            savedRevision={message.journalRevision}
            className={cn('pt-1 pb-2', asStep ? NATIVE_CHAT_STEP_DETAIL_CLASS : 'ml-5.5')}
          />
        </NativeChatReplyRevealsContext.Provider>
      </CollapsibleContent>
    </Collapsible>
  )
}
