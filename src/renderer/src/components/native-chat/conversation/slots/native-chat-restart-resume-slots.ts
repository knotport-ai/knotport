import { foldNativeChatRestartResume } from '../../../../../../shared/native-chat/transcript/folding/native-chat-restart-resume-fold'
import { NATIVE_CHAT_ROW_GAP_PX } from '../../viewport/virtualization/native-chat-row-height-estimate'
import type { NativeChatTranscriptSlotsInput } from './native-chat-transcript-input'
import { nativeChatMessageSlotHeight } from './native-chat-message-slot-height'
import type {
  NativeChatMessageSlot,
  NativeChatTranscriptSlot
} from './native-chat-transcript-slots'

/** The event's one line, as `NativeChatEventRow` draws it. */
const RESTART_RESUME_ROW_PX = 24

/** Draws a restart that cut a reply as one event row. A row it stands for goes, unless its turn's bar,
 *  diff or pull requests still draw there. */
export function foldNativeChatRestartResumeSlots(
  slots: NativeChatTranscriptSlot[],
  typography: NativeChatTranscriptSlotsInput['typography']
): NativeChatTranscriptSlot[] {
  const rows = slots.filter((slot): slot is NativeChatMessageSlot => slot.kind === 'message')
  const { events, absorbed } = foldNativeChatRestartResume(
    rows.map((slot) => slot.message),
    (index) => {
      const slot = rows[index]!
      return slot.drawsMessage && slot.receipt === undefined && slot.leaving !== 'row'
    }
  )
  if (events.size === 0) {
    return slots
  }
  const spacing = typography?.spacingScale ?? 1
  let row = -1
  return slots.flatMap((slot): NativeChatTranscriptSlot[] => {
    if (slot.kind !== 'message') {
      return [slot]
    }
    row += 1
    const event = events.get(row)
    if (!event && !absorbed.has(row)) {
      return [slot]
    }
    const chrome =
      slot.status || slot.turnDiff || slot.openedPullRequests
        ? nativeChatMessageSlotHeight(slot.message, { ...slot, folded: true }, typography)
        : null
    if (event) {
      const line = RESTART_RESUME_ROW_PX * spacing
      return [
        {
          ...slot,
          restartResume: event,
          estimatedHeight: chrome === null ? line : chrome + NATIVE_CHAT_ROW_GAP_PX + line
        }
      ]
    }
    return chrome === null ? [] : [{ ...slot, drawsMessage: false, estimatedHeight: chrome }]
  })
}
