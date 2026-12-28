import { readRichChatSelection } from '../../../../../shared/native-chat/copy/rich-copy-selection'
import type { RichCopyContent } from '../../../../../shared/native-chat/copy/rich-copy-document'
import {
  nativeChatSelectionText,
  selectionContentBelongsToRoot,
  shadowTreeSelection
} from '../../../../../shared/native-chat/input/quotes/native-chat-quote-selection'

const TRANSCRIPT_SELECTOR = '[data-native-chat-scroll]'

export function readNativeChatTranscriptSelection(root: HTMLElement): string {
  const selection = window.getSelection()
  const transcript = root.querySelector(TRANSCRIPT_SELECTOR)
  const shadow = selection ? shadowTreeSelection(selection) : null
  if (shadow) {
    return transcript?.contains(shadow.host) ? selection!.toString() : ''
  }
  if (!selection || !transcript || !selectionContentBelongsToRoot(selection, transcript)) {
    return ''
  }
  return nativeChatSelectionText(selection, transcript)
}

/** The same selection in both formats, or null where only its text can be copied. */
export function readRichTranscriptSelection(root: HTMLElement | null): RichCopyContent | null {
  const transcript = root?.querySelector(TRANSCRIPT_SELECTOR)
  return transcript ? readRichChatSelection(window.getSelection(), transcript) : null
}
