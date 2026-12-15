import type { createCodexAppServerRecordDispatcher } from './codex-app-server-record-dispatch'
import type { createCodexRecordReader } from './codex-agent-message-delta-merging'
import type { CodexAppServerConnectionHandlers } from './codex-app-server-connection-types'

export function incomingFrames(
  handlers: CodexAppServerConnectionHandlers,
  dispatcher: ReturnType<typeof createCodexAppServerRecordDispatcher>
): Pick<Parameters<typeof createCodexRecordReader>[0], 'onRecord' | 'onRejected'> {
  return {
    onRecord: (parsed, line) => {
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
        handlers.onUnhandledFrame?.('frame:invalid-json', line)
        return
      }
      dispatcher.dispatch(parsed as Record<string, unknown>)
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
