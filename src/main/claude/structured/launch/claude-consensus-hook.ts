import type { HookCallback } from '@anthropic-ai/claude-agent-sdk'
import { collabSessionWriteRefusal } from '../../../agent-hooks/collab-hook-ports'

/** A chat or worker Knotport runs through the SDK posts no terminal hooks, so its writes are asked
 *  about here: one inside an open design conflict waits for the owner, every other passes. */
export function createClaudeConsensusPreToolUseHook(sessionId: string): HookCallback {
  return async (input) => {
    if (input.hook_event_name !== 'PreToolUse') {
      return {}
    }
    const refusal = await collabSessionWriteRefusal({ sessionId, toolInput: input.tool_input })
    return refusal
      ? {
          hookSpecificOutput: {
            hookEventName: 'PreToolUse',
            permissionDecision: 'deny',
            permissionDecisionReason: refusal
          }
        }
      : {}
  }
}
