import type { CommandSpec } from './command-spec'
import { COMMAND_SCOPED_FLAG_HELP } from './command-scoped-flag-help'
import { FLAG_HELP_TEXT } from './flag-help-text'

// Flag help every command of a group shares unless the command says otherwise.
const GROUP_SCOPED_FLAG_HELP: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  orchestration: {
    full: '--full                 Print the full record Knotport returned instead of the concise view',
    task: '--task <task_id>       Orchestration Task id',
    spec: '--spec <text>          What the work is; creates a new Task',
    deps: '--deps <json_array>    JSON array of Task ids this Task waits on',
    parent: '--parent <task_id>     Parent Task of the new Task',
    run: '--run <run_id>         Orchestration Run id',
    dispatch: '--dispatch <dispatch_id> Dispatch id (ctx_...)',
    from: '--from <handle>        Your own handle; must match the session running the command',
    for: '--for <message_id>     Link the worker to a question you took and are answering'
  },
  linear: {
    workspace: '--workspace <id>      Connected Linear workspace id',
    body: '--body <text>         Linear comment or issue body',
    'body-file': '--body-file <path|->  Read Linear body from a file or stdin',
    'write-id': '--write-id <uuid>     Retry id from linear_write_unconfirmed',
    to: '--to <state>          Exact Linear workflow state name'
  },
  account: {
    agent: '--agent <id>           Account provider: claude, codex, opencode, devin, or antigravity'
  }
}

type FlagHelpSpec = Pick<CommandSpec, 'path' | 'flagHelp' | 'usage' | 'allowedFlags'>

/** One help line for a flag of a command: the spec's own, then the command's, the group's, and shared help. */
export function resolveFlagHelp(spec: FlagHelpSpec, flag: string): string {
  const command = spec.path.join(' ')
  return (
    spec.flagHelp?.[flag] ??
    COMMAND_SCOPED_FLAG_HELP[command]?.[flag] ??
    groupFlagHelp(spec.path, flag) ??
    FLAG_HELP_TEXT[flag] ??
    fileTwinFlagHelp(spec, flag) ??
    `--${flag}`
  )
}

// `--note-file` beside `--note` reads that text from a file; the usage line says when `-` means stdin.
function fileTwinFlagHelp(spec: FlagHelpSpec, flag: string): string | undefined {
  const base = flag.endsWith('-file') ? flag.slice(0, -'-file'.length) : ''
  if (!base || !spec.allowedFlags.includes(base)) {
    return undefined
  }
  const placeholder = new RegExp(`--${flag} (<[^>]+>)`).exec(spec.usage)?.[1] ?? '<path>'
  const stdin = placeholder.includes('|-') ? ' or stdin (-)' : ''
  return `--${flag} ${placeholder}  Read --${base} from a file${stdin}`
}

function groupFlagHelp(path: readonly string[], flag: string): string | undefined {
  for (let depth = path.length - 1; depth > 0; depth--) {
    const help = GROUP_SCOPED_FLAG_HELP[path.slice(0, depth).join(' ')]?.[flag]
    if (help) {
      return help
    }
  }
  return undefined
}

export function formatFlagHelp(flag: string): string {
  return FLAG_HELP_TEXT[flag] ?? `--${flag}`
}
