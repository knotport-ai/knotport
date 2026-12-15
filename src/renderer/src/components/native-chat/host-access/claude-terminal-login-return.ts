import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { useNativeChatViewGuard } from '../pane/ownership/native-chat-view-memory'

/** The login terminal can outlive the released view; its return belongs to this chat tab. */
export function useClaudeTerminalLoginReturn(agent: string) {
  return useNativeChatViewGuard<string | null>(
    agent === 'claude' ? 'claude-terminal-login-return' : undefined,
    null
  )
}

export function claudeTerminalLoginContext(
  target: RuntimeClientTarget,
  sessionId: string,
  scope: string
): string {
  return JSON.stringify([target, sessionId, scope])
}
