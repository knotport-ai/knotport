// Strictly audited predicate for auto-approving single, unchained, read-only Knotport CLI
// discovery commands: all of them on owner sessions, and only those that show nothing of the owner's
// on a session held to someone else (none where its tools are cut off, as on a UCP session).
import { KNOTPORT_CLI_SHELL_LAUNCHER } from '../../shared/cli/knotport-cli-display-command'

export type SafeKnotportDiscoveryContext = {
  /** The session is held to someone other than the owner. */
  confined?: boolean
  /** Such a session keeps its tools, so it may run the few commands safe for anyone in its chat. Absent,
   *  it runs none. */
  memberTools?: boolean
  /** Read-only / look-around / reply-only runs use their own dedicated approval handler. */
  readOnly?: boolean
  /** Any `-confined-` session ID counts as confined. */
  sessionId?: string
}

const ALLOWED_SHELL_WRAPPERS = new Set([
  'sh',
  'bash',
  'zsh',
  '/bin/sh',
  '/bin/bash',
  '/bin/zsh',
  '/usr/bin/sh',
  '/usr/bin/bash',
  '/usr/bin/zsh'
])

const ALLOWED_LAUNCHER_PREFIXES = [
  KNOTPORT_CLI_SHELL_LAUNCHER,
  '"${KNOTPORT_CLI_COMMAND:-knotport-dev}"',
  '${KNOTPORT_CLI_COMMAND:-knotport}',
  '${KNOTPORT_CLI_COMMAND:-knotport-dev}'
] as const

// Reject any shell chaining, piping, redirection, backgrounding, substitution, or control chars.
const FORBIDDEN_METACHAR_RE = /[;|&><`$\n\r\0(){}]/
const POSIX_KNOTPORT_PATH_RE = /^(?:\/[^\s/]+)+\/knotport(?:-dev|-ide)?$/
const WIN_KNOTPORT_PATH_RE = /^[A-Za-z]:\\(?:[^\\\s]+\\)*knotport(?:-dev|-ide)?(?:\.exe|\.cmd)?$/i

function isAllowedExecutable(token: string): boolean {
  if (token === 'knotport' || token === 'knotport-dev' || token === 'knotport-ide') {
    return true
  }
  if (token.includes('..')) {
    return false
  }
  return POSIX_KNOTPORT_PATH_RE.test(token) || WIN_KNOTPORT_PATH_RE.test(token)
}

/** Parses a single shell-quoted string with no trailing tokens (for unwrapping `sh -c "<cmd>"`). */
function parseSingleQuotedArg(raw: string): string | null {
  const trimmed = raw.trim()
  if (trimmed.length < 2) {
    return null
  }
  const quote = trimmed[0]
  if (quote === "'") {
    const end = trimmed.indexOf("'", 1)
    if (end !== trimmed.length - 1) {
      return null
    }
    return trimmed.slice(1, end)
  }
  if (quote === '"') {
    let out = ''
    let i = 1
    while (i < trimmed.length) {
      const ch = trimmed[i]!
      if (ch === '\\') {
        const next = trimmed[i + 1]
        if (next === undefined) {
          return null
        }
        out += next
        i += 2
        continue
      }
      if (ch === '"') {
        return i === trimmed.length - 1 ? out : null
      }
      out += ch
      i += 1
    }
    return null
  }
  return null
}

/** Unwraps at most one simple `/bin/zsh -lc "<cmd>"` or `/bin/sh -c '<cmd>'` wrapper. */
function unwrapSimpleShellWrapper(command: string): { inner: string; unwrapped: boolean } | null {
  const match = /^(\S+)\s+(-lc|-c)\s+([\s\S]+)$/.exec(command)
  if (!match) {
    return { inner: command, unwrapped: false }
  }
  const [, shell, , payload] = match
  if (!shell || !ALLOWED_SHELL_WRAPPERS.has(shell)) {
    return null
  }
  const parsed = parseSingleQuotedArg(payload ?? '')
  if (parsed === null) {
    return null
  }
  return { inner: parsed.trim(), unwrapped: true }
}

/** Strict single-command tokenizer (no metacharacters allowed, rejects unclosed quotes). */
function tokenizeSimpleCommand(input: string): string[] | null {
  if (!input || FORBIDDEN_METACHAR_RE.test(input)) {
    return null
  }
  const tokens: string[] = []
  let current = ''
  let inToken = false
  let i = 0
  while (i < input.length) {
    const ch = input[i]!
    if (ch === ' ' || ch === '\t') {
      if (inToken) {
        tokens.push(current)
        current = ''
        inToken = false
      }
      i += 1
      continue
    }
    if (ch === "'") {
      inToken = true
      const end = input.indexOf("'", i + 1)
      if (end === -1) {
        return null
      }
      current += input.slice(i + 1, end)
      i = end + 1
      continue
    }
    if (ch === '"') {
      inToken = true
      i += 1
      let closed = false
      while (i < input.length) {
        const inner = input[i]!
        if (inner === '\\') {
          const next = input[i + 1]
          if (next === undefined) {
            return null
          }
          current += next
          i += 2
          continue
        }
        if (inner === '"') {
          closed = true
          i += 1
          break
        }
        current += inner
        i += 1
      }
      if (!closed) {
        return null
      }
      continue
    }
    if (ch === '\\') {
      const next = input[i + 1]
      if (next === undefined) {
        return null
      }
      inToken = true
      current += next
      i += 2
      continue
    }
    inToken = true
    current += ch
    i += 1
  }
  if (inToken) {
    tokens.push(current)
  }
  return tokens
}

function isAllowedDiscoveryArgs(args: readonly string[]): boolean {
  const [first, second, third] = args
  if (!first || !second) {
    return false
  }
  // Prints the CLI's own help, whatever follows.
  if (first === 'help') {
    return true
  }
  if (first === 'bot') {
    if (second === 'list' || second === 'delegations') {
      return third === undefined || third.startsWith('-')
    }
    if (second === 'chats') {
      // Never auto-approve `bot chats open` (mutates UI tabs/focus).
      return third === undefined || third.startsWith('-')
    }
    if (second === 'work') {
      return third === 'list'
    }
    if (second === 'item') {
      return third === 'list' || third === 'show'
    }
    if (second === 'connectors') {
      if (third !== undefined && !third.startsWith('-')) {
        return false
      }
      return !args.slice(2).some((arg) => arg === '--offer' || arg.startsWith('--offer='))
    }
    if (second === 'tools') {
      // ONLY bare `bot tools` (optionally with flags) or `bot tools list`; NEVER add/rm/remove/connect.
      return third === undefined || third === 'list' || third.startsWith('-')
    }
    return false
  }
  if (first === 'repo') {
    return second === 'list' && (third === undefined || third.startsWith('-'))
  }
  if (first === 'agent') {
    return (
      second === 'installed' && (args.length === 2 || (args.length === 3 && third === '--json'))
    )
  }
  if (first === 'worktree') {
    return second === 'ps' && (third === undefined || third.startsWith('-'))
  }
  if (first === 'network') {
    return second === 'discover' && (third === undefined || third.startsWith('-'))
  }
  if (first === 'skills') {
    return second === 'get' || second === 'list'
  }
  return false
}

/** Built-in help and guides, and `bot delegations`, which the host answers for the chat's own conversation only. */
function isMemberDiscoveryArgs(args: readonly string[]): boolean {
  const [first, second] = args
  return (
    isAllowedDiscoveryArgs(args) &&
    (first === 'help' || first === 'skills' || (first === 'bot' && second === 'delegations'))
  )
}

type ArgsCheck = (args: readonly string[]) => boolean

function isSafeInnerCommandString(raw: string, allowsArgs: ArgsCheck): boolean {
  const trimmed = raw.trim()
  if (!trimmed || /[\n\r\0]/.test(trimmed)) {
    return false
  }
  for (const prefix of ALLOWED_LAUNCHER_PREFIXES) {
    if (trimmed.startsWith(prefix)) {
      const remainder = trimmed.slice(prefix.length)
      if (!/^[ \t]+/.test(remainder)) {
        return false
      }
      const args = tokenizeSimpleCommand(remainder.trim())
      return args !== null && allowsArgs(args)
    }
  }
  const tokens = tokenizeSimpleCommand(trimmed)
  if (!tokens || tokens.length < 2) {
    return false
  }
  const [exe, ...args] = tokens
  return Boolean(exe && isAllowedExecutable(exe) && allowsArgs(args))
}

/** Returns true ONLY for single, unchained, read-only Knotport CLI discovery commands this session may run. */
export function isSafeKnotportDiscoveryCommand(
  command: unknown,
  context: SafeKnotportDiscoveryContext = {}
): boolean {
  const heldToOther =
    context.confined === true || context.sessionId?.includes('-confined-') === true
  if (context.readOnly === true || (heldToOther && context.memberTools !== true)) {
    return false
  }
  const allowsArgs = heldToOther ? isMemberDiscoveryArgs : isAllowedDiscoveryArgs
  if (Array.isArray(command)) {
    if (
      command.length === 0 ||
      !command.every((part): part is string => typeof part === 'string')
    ) {
      return false
    }
    if (
      command.length === 3 &&
      ALLOWED_SHELL_WRAPPERS.has(command[0]!) &&
      (command[1] === '-c' || command[1] === '-lc')
    ) {
      return isSafeInnerCommandString(command[2]!, allowsArgs)
    }
    if (command.some((part) => FORBIDDEN_METACHAR_RE.test(part))) {
      return false
    }
    const [exe, ...args] = command
    return Boolean(exe && isAllowedExecutable(exe) && allowsArgs(args))
  }
  if (typeof command !== 'string') {
    return false
  }
  const trimmed = command.trim()
  if (!trimmed || /[\n\r\0]/.test(trimmed)) {
    return false
  }
  const unwrapped = unwrapSimpleShellWrapper(trimmed)
  if (!unwrapped) {
    return false
  }
  return isSafeInnerCommandString(unwrapped.inner, allowsArgs)
}
