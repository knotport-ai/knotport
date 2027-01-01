import { useContext } from 'react'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import {
  nativeChatReasoningDisclosureKey,
  nativeChatThoughtDraws,
  type NativeChatLiveReasoning
} from '../../../../../../shared/native-chat/transcript/row-content/native-chat-reasoning-row'
import {
  NativeChatReplyRevealsContext,
  useNativeChatHeldReveals
} from '../../markdown/native-chat-reply-reveals'
import { useNativeChatDisclosure } from '../../messages/disclosure/native-chat-disclosure-store'
import { NativeChatRunToggleContext } from '../../tools/runs/native-chat-run-toggle-context'
import { NativeChatReasoningBody } from '../../messages/reasoning/NativeChatReasoningBody'

/** Only a thought with readable words opens, as its row will once it ends. */
function opensThought(thought: NativeChatLiveReasoning | null): thought is NativeChatLiveReasoning {
  return thought !== null && nativeChatThoughtDraws(thought.message)
}

/** The foot line over the thought it stands for. Opened by the key of the thought's own row, so what the
 *  reader opened here is open there when the thought ends. */
export function NativeChatFootThought({
  thought,
  children
}: {
  thought: NativeChatLiveReasoning | null
  /** The line, holding the trigger. */
  children: React.ReactNode
}): React.JSX.Element {
  const shown = opensThought(thought) ? thought : null
  const disclosureKey = shown ? nativeChatReasoningDisclosureKey(shown.message.id) : undefined
  const { open, setOpen } = useNativeChatDisclosure(disclosureKey, false)
  const onToggled = useContext(NativeChatRunToggleContext)
  const heldReveals = useNativeChatHeldReveals(disclosureKey)
  return (
    <Collapsible
      open={shown !== null && open}
      onOpenChange={(next) => {
        setOpen(next)
        if (shown) {
          onToggled?.(shown.message.id, next, disclosureKey)
        }
      }}
    >
      {children}
      {shown && disclosureKey ? (
        <CollapsibleContent animation="height">
          <NativeChatReplyRevealsContext.Provider value={heldReveals}>
            <NativeChatReasoningBody
              rowKey={disclosureKey}
              markdown={shown.markdown}
              streaming
              savedRevision={shown.message.journalRevision}
              className="ml-5.5 pt-1 pb-2"
            />
          </NativeChatReplyRevealsContext.Provider>
        </CollapsibleContent>
      ) : null}
    </Collapsible>
  )
}

/** The line's words, which open the thought where it has any to read. */
export function NativeChatFootThoughtTrigger({
  thought,
  children
}: {
  thought: NativeChatLiveReasoning | null
  children: React.ReactNode
}): React.JSX.Element {
  return opensThought(thought) ? (
    <CollapsibleTrigger asChild>
      <button
        type="button"
        data-native-chat-foot-thought=""
        className="inline-flex min-w-0 max-w-full rounded-sm outline-none transition-colors hover:text-chat-process-strong focus-visible:ring-2 focus-visible:ring-ring"
      >
        {children}
      </button>
    </CollapsibleTrigger>
  ) : (
    <>{children}</>
  )
}
