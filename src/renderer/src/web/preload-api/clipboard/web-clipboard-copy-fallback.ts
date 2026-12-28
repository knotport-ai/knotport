// Plain HTTP lacks navigator.clipboard; copy within a user gesture without putting copied text in the DOM.
export function copyClipboardTextViaExecCommand(text: string, doc: Document = document): boolean {
  // Without HTML of its own, a paste that prefers HTML could find the page's selection instead.
  return copyClipboardRichTextViaExecCommand({ text, html: '' }, doc)
}

export function copyClipboardRichTextViaExecCommand(
  { text, html }: { text: string; html: string },
  doc: Document = document
): boolean {
  if (typeof doc.execCommand !== 'function' || typeof doc.addEventListener !== 'function') {
    return false
  }
  let served = false
  const onCopy = (event: ClipboardEvent): void => {
    if (!event.clipboardData) {
      return
    }
    event.clipboardData.setData('text/plain', text)
    event.clipboardData.setData('text/html', html)
    // The chat and xterm write what is selected; preventDefault cannot block them, so stop them too.
    event.stopImmediatePropagation()
    event.preventDefault()
    served = true
  }
  // Capturing on the document comes before every handler on the page, the chat's own included.
  doc.addEventListener('copy', onCopy, true)
  try {
    // Chromium can return true even when no handler supplied clipboard data.
    return doc.execCommand('copy') === true && served
  } catch {
    return false
  } finally {
    doc.removeEventListener('copy', onCopy, true)
  }
}
