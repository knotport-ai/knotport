import type { AgentJournalRenderItem } from '../../../../../../shared/agent-session/journal/agent-session-journal-types'
import { isRootAgentJournalItem } from '../../../../../../shared/agent-session/journal/agent-session-journal-producer'
import { toolInputCommand } from '../../../../../../shared/native-chat/tools/native-chat-tool-summary'
import { isCommandToolName } from '../../../../../../shared/native-chat/tools/native-chat-tool-activity'

/** A shell wrapper may exit successfully after an unsent CLI write. Only inspect
 * the current turn's command results, never infer an item from chat prose. */
export function unresolvedItemWrite(rows: readonly AgentJournalRenderItem[]): boolean {
  for (let i = rows.length - 1; i >= 0; i--) {
    const row = rows[i]
    if (!isRootAgentJournalItem(row)) {
      continue
    }
    const { body } = row
    if (body.kind === 'turn') {
      break
    }
    if (body.kind !== 'tool-call' || !body.output || !isCommandToolName(body.name)) {
      continue
    }
    const output = body.output.head.trim()
    if (!output.includes('Item tracking failed.') && !output.includes('runtime_unavailable')) {
      continue
    }
    const command =
      toolInputCommand(body.input) ?? (typeof body.input === 'string' ? body.input : '')
    if (!/\bbot\s+item\s+(?:add|set|deliver|comment|done|cancel|link|reassign)\b/.test(command)) {
      continue
    }
    if (
      output.startsWith('Item tracking failed. ') ||
      output.startsWith('Error: Item tracking failed. ')
    ) {
      return true
    }
    if (body.output.truncated || !output.startsWith('{')) {
      continue
    }
    try {
      const result = JSON.parse(output)
      if (
        result?.ok === false &&
        result.error?.code === 'runtime_unavailable' &&
        result.error.data?.requestSent === false &&
        (result.error.data.itemTracking === 'not-sent' ||
          result.error.message ===
            "This session's agent broker is unavailable. The command was not sent.")
      ) {
        return true
      }
    } catch {
      // Truncated output cannot establish the outcome of a write.
    }
  }
  return false
}
