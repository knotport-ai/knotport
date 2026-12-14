import type { startCodexAppServerProcess } from './codex-app-server-process'
import type { createCodexAppServerRecordDispatcher } from './codex-app-server-record-dispatch'
import type { createCodexRecordReader } from './codex-agent-message-delta-merging'
import { observeCodexBotOwnerTurn } from './codex-app-server-owner-turn'
import type { CodexAppServerConnectionHandlers } from './codex-app-server-connection-types'
type Launch = Awaited<ReturnType<typeof startCodexAppServerProcess>>
export function incomingFrames(
  handlers: CodexAppServerConnectionHandlers,
  dispatcher: ReturnType<typeof createCodexAppServerRecordDispatcher>,
  ordinary: Launch['ordinary'],
  botTurn: Launch['botTurn']
): Pick<Parameters<typeof createCodexRecordReader>[0], 'onRecord' | 'onRejected'> {
  return {
    onRecord: (parsed, line) => {
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
        handlers.onUnhandledFrame?.('frame:invalid-json', line)
        return
      }
      const frame = parsed as Record<string, unknown>
      if (
        ordinary &&
        frame.id === undefined &&
        (frame.method === 'turn/completed' || frame.method === 'error')
      ) {
        delete ordinary.delegatedBy
      }
      observeCodexBotOwnerTurn(botTurn, frame)
      dispatcher.dispatch(frame)
    },
    onRejected: (rejected) => {
      if (rejected.kind === 'invalid-json') {
        handlers.onUnhandledFrame?.('frame:invalid-json', rejected.line)
      } else {
        dispatcher.rejectOversized(rejected)
      }
    }
  }
}
