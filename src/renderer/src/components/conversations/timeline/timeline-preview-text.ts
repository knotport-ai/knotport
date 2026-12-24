import { truncateOutlinePreview } from '../../../../../shared/agent-session/view/messages/agent-session-conversation-outline'
import { createMarkdownFenceTracker } from '../../../../../shared/markdown/markdown-fence-scanner'

const PREVIEW_MAX_CHARS = 200
const PREVIEW_MAX_LINES = 2

export function timelineTimestamp(value: string | number | null | undefined): number | null {
  const parsed = typeof value === 'string' ? Date.parse(value) : (value ?? Number.NaN)
  return Number.isFinite(parsed) ? parsed : null
}

function firstLines(text: string, read: (line: string) => string | null): string {
  const lines: string[] = []
  for (const raw of text.split(/\r?\n/)) {
    const line = read(raw.trim())?.replace(/\s+/g, ' ').trim()
    if (line && lines.push(line) === PREVIEW_MAX_LINES) {
      break
    }
  }
  return truncateOutlinePreview(lines.join(' '), PREVIEW_MAX_CHARS)
}

/** What a person wrote, on one line. */
export function timelinePersonText(text: string): string {
  return firstLines(text, (line) => line)
}

/** A bot's reply on one line, without its code blocks and markdown marks. */
export function timelineBotText(text: string): string {
  const fences = createMarkdownFenceTracker()
  return firstLines(text, (line) => {
    if (fences.consume(line) || fences.insideFence) {
      return null
    }
    const plain = line.replace(/^(?:[#>]+|[-*+]|\d+[.)])\s+/, '').replace(/\*\*|`/g, '')
    return /[\p{L}\p{N}]/u.test(plain) ? plain : null
  })
}
