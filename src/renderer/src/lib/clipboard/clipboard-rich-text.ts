import type { RichCopyContent } from '../../../../shared/native-chat/copy/rich-copy-document'
import { RICH_CHAT_COPY } from '../../../../shared/native-chat/copy/rich-copy-switch'

/** Writes both formats at once, and at least the words where only those are taken. */
export async function writeClipboardRichContent(content: RichCopyContent): Promise<void> {
  if (RICH_CHAT_COPY.enabled) {
    try {
      await window.api.ui.writeClipboardRichText(content)
      return
    } catch (error) {
      // The words alone still paste anywhere.
      console.warn('[clipboard] Copying without formatting:', error)
    }
  }
  await window.api.ui.writeClipboardText(content.text)
}
