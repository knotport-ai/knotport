import { botProviderDisplayName } from '../../../../../../shared/bots/provider-failover'
import {
  nativeChatNoticeBlock,
  nativeChatNoticeLook
} from '../../../../../../shared/native-chat/transcript/notices/native-chat-notice'
import type { NativeChatTranscriptSlot } from './native-chat-transcript-slots'

/** Merge a standalone provider-failover notice into an immediately preceding harness-switch divider
 *  for the same switch so the transcript never shows two redundant stacked switch notices. */
export function foldAdjacentProviderFailoverNotices(
  slots: NativeChatTranscriptSlot[]
): NativeChatTranscriptSlot[] {
  if (slots.length < 2) {
    return slots
  }
  const out: NativeChatTranscriptSlot[] = []
  for (const slot of slots) {
    const prev = out.at(-1)
    if (
      prev?.kind === 'message' &&
      prev.drawsMessage &&
      prev.message.role === 'system' &&
      slot.kind === 'message' &&
      slot.drawsMessage &&
      slot.message.role === 'system' &&
      !slot.status &&
      !slot.turnDiff &&
      !slot.openedPullRequests
    ) {
      const prevBlock = nativeChatNoticeBlock(prev.message.blocks)
      const currBlock = nativeChatNoticeBlock(slot.message.blocks)
      if (prevBlock && currBlock) {
        const prevLook = nativeChatNoticeLook(prevBlock)
        const currLook = nativeChatNoticeLook(currBlock)
        if (
          prevLook.kind === 'harness-switched' &&
          currLook.kind === 'provider-failover' &&
          botProviderDisplayName(prevLook.fromAgent).toLowerCase() ===
            currLook.fromLabel.toLowerCase() &&
          botProviderDisplayName(prevLook.toAgent).toLowerCase() === currLook.toLabel.toLowerCase()
        ) {
          prev.failoverReason = currLook.reason
          continue
        }
      }
    }
    out.push(slot)
  }
  return out
}
