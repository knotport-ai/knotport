export async function writeAccountClipboardText(text: string): Promise<void> {
  if (typeof window.api?.ui?.writeClipboardText === 'function') {
    await window.api.ui.writeClipboardText(text)
    return
  }
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text)
    return
  }
  throw new Error('Clipboard unavailable')
}
