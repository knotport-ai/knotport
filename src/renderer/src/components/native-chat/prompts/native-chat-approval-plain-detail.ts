import { isRecord } from '../../../../../shared/agent-status/child-work/agent-status-child-work-value-guards'
import { normalizeToolInput } from '../../../../../shared/native-chat/tools/native-chat-tool-summary'

/** One argument of the call being approved, in words: its name and its whole value. `path` is where
 *  the call holds it, since two keys can read as the same words. */
export type NativeChatApprovalArgument = { path: string; name: string; value: string }

/** Nesting deeper than this stays in the provider's own notation, so a card never grows without end. */
const MAX_DEPTH = 4

/** `file_path` / `filePath` → "File path". A name with no words of its own is kept as it came. */
function argumentName(key: string): string {
  const words = key
    .replaceAll(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replaceAll(/[_-]+/g, ' ')
    .trim()
  if (words === '') {
    return key
  }
  const lower = words
    .split(/\s+/)
    .map((word) => (/^[A-Z0-9]{2,}$/.test(word) ? word : word.toLowerCase()))
    .join(' ')
  return lower.charAt(0).toUpperCase() + lower.slice(1)
}

function plainScalar(value: unknown): string | null {
  if (typeof value === 'string') {
    return value === '' ? '""' : value
  }
  return value === null || typeof value === 'number' || typeof value === 'boolean'
    ? String(value)
    : null
}

function collect(
  path: string,
  name: string,
  value: unknown,
  depth: number,
  into: NativeChatApprovalArgument[]
): void {
  const scalar = plainScalar(value)
  if (scalar !== null) {
    into.push({ path, name, value: scalar })
    return
  }
  const entries: [key: string, words: string, item: unknown][] = Array.isArray(value)
    ? value.map((item, index) => [String(index), String(index + 1), item])
    : isRecord(value)
      ? Object.entries(value).map(([key, item]) => [key, argumentName(key).toLowerCase(), item])
      : []
  if (entries.length === 0 || depth >= MAX_DEPTH) {
    into.push({ path, name, value: JSON.stringify(value) ?? String(value) })
    return
  }
  for (const [key, words, item] of entries) {
    collect(`${path}/${JSON.stringify(key)}`, `${name} · ${words}`, item, depth + 1, into)
  }
}

/** A call's stored JSON input as named lines, every argument kept; null when the detail is not such
 *  input (a diff, a command, a cut-off record), which the card draws as stored. */
export function nativeChatApprovalArguments(detail: string): NativeChatApprovalArgument[] | null {
  const input = normalizeToolInput(detail)
  if (!isRecord(input) || Array.isArray(input)) {
    return null
  }
  const found: NativeChatApprovalArgument[] = []
  for (const [key, value] of Object.entries(input)) {
    collect(JSON.stringify(key), argumentName(key), value, 1, found)
  }
  return found.length > 0 ? found : null
}
