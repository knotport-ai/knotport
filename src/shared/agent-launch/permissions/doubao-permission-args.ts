import { tokenizeStartupCommand, type AgentStartupShell } from '../startup/tui-agent-startup-shell'
import { YOLO_TUI_AGENT_ARGS } from './tui-agent-permissions'

// Command and Arguments are edited separately, but Doubao rejects these modes together.
export function doubaoPermissionConflict(
  command: string | undefined,
  args: readonly string[],
  shell: AgentStartupShell
): boolean {
  const parsed = tokenizeStartupCommand(command ?? '', shell)
  const tokens = parsed.ok ? [...parsed.tokens, ...args] : args
  return (
    tokens.some((token) => token === YOLO_TUI_AGENT_ARGS.doubao) &&
    tokens.some((token) => token === '--permission-mode' || token.startsWith('--permission-mode='))
  )
}
