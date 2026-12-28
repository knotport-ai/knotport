import { redactSecretLike } from '../../../../../../shared/crash-reporting/crash-report-redaction'
import { errorMessage } from '../../../../../../shared/errors/error-message'
import { readIpcErrorDetail } from '@/runtime/errors/ipc-error'

const MAX_LINES = 6
const MAX_CHARS = 600
const ELLIPSIS = '…'
const COMMAND_FAILED_LINE = /^\s*Command failed:/i
const PRIMARY_GIT_LINE = /^\s*(?:!|(?:error|fatal):)/i
const SECONDARY_GIT_LINE = /^\s*(?:hint|remote):/i
const BARE_REMOTE_LINE = /^\s*remote:\s*$/i

function sliceStartRedacted(line: string, budget: number): string {
  const safe = redactSecretLike(line)
  if (safe.length <= budget) {
    return safe
  }
  return safe.slice(0, Math.max(1, budget)).trimEnd()
}

function sliceEndRedacted(line: string, budget: number): string {
  const safe = redactSecretLike(line)
  if (safe.length <= budget) {
    return safe
  }
  return safe.slice(-Math.max(1, budget)).trimStart()
}

type IndexedLine = {
  index: number
  text: string
}

/**
 * Marker mode: always keep `!`, `error:`, and `fatal:` lines first, then fill remaining slots
 * with `hint:` and non-blank `remote:` lines in their original order. Render kept lines in
 * original order and end with `…` when any non-blank marker line was cut.
 */
function capMarkerLines(lines: readonly string[]): string {
  const primary: IndexedLine[] = []
  const secondary: IndexedLine[] = []
  for (let index = 0; index < lines.length; index += 1) {
    const text = lines[index]!
    if (PRIMARY_GIT_LINE.test(text)) {
      primary.push({ index, text })
    } else if (SECONDARY_GIT_LINE.test(text) && !BARE_REMOTE_LINE.test(text)) {
      secondary.push({ index, text })
    }
  }

  const totalCandidates = primary.length + secondary.length
  const totalCharsAll =
    [...primary, ...secondary].reduce((sum, item) => sum + item.text.length, 0) +
    Math.max(0, totalCandidates - 1)
  const willCut = totalCandidates > MAX_LINES || totalCharsAll > MAX_CHARS
  const budget = willCut ? MAX_CHARS - (ELLIPSIS.length + 1) : MAX_CHARS

  const selected: IndexedLine[] = []
  let used = 0
  let cut = false

  const tryAdd = (entry: IndexedLine): boolean => {
    if (selected.length >= MAX_LINES) {
      cut = true
      return false
    }
    const nextLength = used + (selected.length > 0 ? 1 : 0) + entry.text.length
    if (nextLength > budget) {
      cut = true
      if (selected.length === 0) {
        selected.push({ index: entry.index, text: sliceStartRedacted(entry.text, budget) })
        used = selected[0]!.text.length
      }
      return false
    }
    selected.push(entry)
    used = nextLength
    return true
  }

  for (const entry of primary) {
    tryAdd(entry)
  }
  for (const entry of secondary) {
    tryAdd(entry)
  }

  selected.sort((a, b) => a.index - b.index)
  const body = selected.map((entry) => entry.text).join('\n')
  return cut ? `${body}\n${ELLIPSIS}` : body
}

/**
 * Tail mode (hook output): keep the trailing non-empty lines, never drop the last line, trim
 * from the front if needed, keep the end of a single over-long line, and place `…` at the top
 * where lines were cut.
 */
function capTailLines(lines: readonly string[]): string {
  const kept: string[] = []
  let used = 0
  let cut = false
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    if (kept.length >= MAX_LINES) {
      cut = true
      break
    }
    const line = lines[i]!
    const nextLength = used + (kept.length > 0 ? 1 : 0) + line.length
    if (nextLength > MAX_CHARS) {
      cut = true
      if (kept.length === 0) {
        kept.push(sliceEndRedacted(line, MAX_CHARS - (ELLIPSIS.length + 1)))
      }
      break
    }
    kept.unshift(line)
    used = nextLength
  }

  if (!cut) {
    return kept.join('\n')
  }

  const prefix = `${ELLIPSIS}\n`
  const bodyBudget = MAX_CHARS - prefix.length
  while (kept.length > 1 && kept.join('\n').length > bodyBudget) {
    kept.shift()
  }
  if (kept.length === 1 && kept[0]!.length > bodyBudget) {
    kept[0] = sliceEndRedacted(kept[0]!, bodyBudget)
  }
  return `${prefix}${kept.join('\n')}`
}

/**
 * Shapes raw git stderr (including IPC-wrapped and Linux `Command failed:` errors) into a bounded,
 * secret-redacted summary that keeps git's own failure and hint lines or the tail of hook output.
 */
export function summarizeGitFailure(error: unknown): string {
  const raw = (readIpcErrorDetail(error) ?? errorMessage(error)).replace(/\r\n?/g, '\n')
  const lines = raw
    .split('\n')
    .map((line) => line.trimEnd())
    .filter((line) => line.trim().length > 0)

  if (lines[0] && COMMAND_FAILED_LINE.test(lines[0])) {
    lines.shift()
  }
  if (lines.length === 0) {
    return ''
  }

  const hasMarker = lines.some(
    (line) =>
      PRIMARY_GIT_LINE.test(line) || (SECONDARY_GIT_LINE.test(line) && !BARE_REMOTE_LINE.test(line))
  )
  const shaped = hasMarker ? capMarkerLines(lines) : capTailLines(lines)
  return redactSecretLike(shaped)
}
