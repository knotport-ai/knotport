import { assertClipboardTextWriteWithinLimitWithYield } from '../../../../../shared/clipboard/clipboard-text'
import { getInstalledTauriTransport } from '../tauri-transport'
import { writeWebClipboardText } from './web-clipboard-api'
import { copyClipboardRichTextViaExecCommand } from './web-clipboard-copy-fallback'

/** Both formats in one item; the native shell, whose bridge takes only words, gets those. */
export async function writeWebClipboardRichText(content: {
  text: string
  html: string
}): Promise<void> {
  const { text, html } = content
  if (getInstalledTauriTransport()) {
    await writeWebClipboardText(text)
    return
  }
  // Measured as one, because the two formats share what a single copy may hold.
  await assertClipboardTextWriteWithinLimitWithYield(text + html)
  if (typeof ClipboardItem !== 'undefined' && typeof navigator.clipboard?.write === 'function') {
    try {
      await navigator.clipboard.write([
        new ClipboardItem({
          'text/plain': new Blob([text], { type: 'text/plain' }),
          'text/html': new Blob([html], { type: 'text/html' })
        })
      ])
      return
    } catch {
      // The copy command below still works where the page may not write the clipboard itself.
    }
  }
  if (!copyClipboardRichTextViaExecCommand(content)) {
    await writeWebClipboardText(text)
  }
}
