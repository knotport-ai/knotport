import { formatPlainTextPreview } from '../text/markdown-preview'

/** One line of Markdown as plain words: no `**`, `#`, list marks, code ticks or link syntax. Code
 *  spans keep their contents as written. */
export function markdownPlainLine(line: string): string {
  return formatPlainTextPreview(line)
}
