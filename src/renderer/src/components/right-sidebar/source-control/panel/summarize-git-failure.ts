import { redactSecretLike } from '../../../../../../shared/crash-reporting/crash-report-redaction'
import { errorMessage } from '../../../../../../shared/errors/error-message'
import { readIpcErrorDetail } from '@/runtime/errors/ipc-error'

const MAX_LINES = 6
const MAX_CHARS = 600
const ELLIPSIS = '…'
const COMMAND_FAILED_LINE = /^\s*Command failed:/i
const MEANINGFUL_GIT_LINE = /^\s*(?:!|(?:error|fatal|hint|remote):)/i

function trimToCharBudget(line: string, budget: number): string {
  const safe = redactSecretLike(line)
  if (safe.length <= budget) {
    return safe
  }
  return safe.slice(0, Math.max(1, budget)).trimEnd()
}

function finalizeCapped(kept: string[], cut: boolean): string {
  if (!cut) {
    return kept.join('\n')
  }
  const suffix = `\n${ELLIPSIS}`
  const bodyBudget = MAX_CHARS - suffix.length
  const lines = [...kept]
  while (lines.length > 1 && lines.join('\n').length > bodyBudget) {
    lines.pop()
  }
  if (lines.length === 1 && lines[0]!.length > bodyBudget) {
    lines[0] = trimToCharBudget(lines[0]!, bodyBudget)
  }
  return `${lines.join('\n')}${suffix}`
}

function capFromStart(lines: readonly string[]): string {
  const kept: string[] = []
  let used = 0
  let cut = false
  for (const line of lines) {
    if (kept.length >= MAX_LINES) {
      cut = true
      break
    }
    const nextLength = used + (kept.length > 0 ? 1 : 0) + line.length
    if (nextLength > MAX_CHARS) {
      cut = true
      if (kept.length === 0) {
        kept.push(trimToCharBudget(line, MAX_CHARS - ELLIPSIS.length - 1))
      }
      break
    }
    kept.push(line)
    used = nextLength
  }
  return finalizeCapped(kept, cut)
}

function capFromEnd(lines: readonly string[]): string {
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
        kept.push(trimToCharBudget(line, MAX_CHARS - ELLIPSIS.length - 1))
      }
      break
    }
    kept.unshift(line)
    used = nextLength
  }
  return finalizeCapped(kept, cut)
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

  const meaningful = lines.filter((line) => MEANINGFUL_GIT_LINE.test(line))
  const shaped = meaningful.length > 0 ? capFromStart(meaningful) : capFromEnd(lines)
  return redactSecretLike(shaped)
}
