import type { ReactNode, Ref } from 'react'
import { NativeChatTranscriptTaskLinks } from './messages/events/native-chat-inline-chip'
import {
  NativeChatRunToggleContext,
  type NativeChatRunToggled
} from './tools/runs/native-chat-run-toggle-context'
import { cn } from '@/lib/class-names'
import { NATIVE_CHAT_TRANSCRIPT_COLUMN_CLASS } from './appearance/native-chat-appearance-style'

/** Every transcript draws its rows here: composer-wide, and the region Find in chat searches. */
export function NativeChatTranscriptColumn({
  ref,
  className,
  botFindUnfolded,
  onRunToggled = null,
  children
}: {
  ref?: Ref<HTMLDivElement>
  className?: string
  botFindUnfolded?: boolean
  /** Told as the reader opens or closes a run of steps, or a thought. */
  onRunToggled?: NativeChatRunToggled | null
  children: ReactNode
}): React.JSX.Element {
  return (
    <div
      ref={ref}
      data-native-chat-transcript-column
      data-native-chat-bot-find-unfolded={botFindUnfolded}
      // Shares the composer's maximum width; rail clearance and the 5px inner inset narrow constrained panes.
      className={cn(NATIVE_CHAT_TRANSCRIPT_COLUMN_CLASS, className)}
    >
      <NativeChatRunToggleContext value={onRunToggled}>
        <NativeChatTranscriptTaskLinks value={true}>{children}</NativeChatTranscriptTaskLinks>
      </NativeChatRunToggleContext>
    </div>
  )
}
