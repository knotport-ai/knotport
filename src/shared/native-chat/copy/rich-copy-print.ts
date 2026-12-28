import type { RichCopyContent, RichCopyDocument } from './rich-copy-document'
import { printRichCopyHtml } from './rich-copy-html'
import { printRichCopyText } from './rich-copy-plain-text'

/** Both formats of a document, or null when there are no words in it to copy. */
export function printRichCopy(document: RichCopyDocument): RichCopyContent | null {
  const text = printRichCopyText(document)
  return text.trim() ? { text, html: printRichCopyHtml(document) } : null
}
