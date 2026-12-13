// A read-only Claude session (a bot's look-around or tidy-up): every tool call is decided by Knotport.
import type { HookCallback, Options as ClaudeAgentSdkOptions } from '@anthropic-ai/claude-agent-sdk'
import {
  LOOK_AROUND_DISALLOWED_TOOLS,
  lookAroundToolDecision,
  type ReadOnlySessionMode,
  REPLY_ONLY_REFUSAL
} from '../bots/bot-look-around-policy'
import type { ResolvedTurnToolPolicy } from '../bots/shared-groups/non-owner-tool-policy'

const CONFINED_NON_OWNER_REFUSAL =
  'Tools are disabled in confined non-owner sessions. Reply using only the conversation context.'

const CLAUDE_CONFINED_BUILTIN_DISALLOWED_TOOLS = [
  ...LOOK_AROUND_DISALLOWED_TOOLS,
  'Bash',
  'PowerShell',
  'Read',
  'Grep',
  'Glob',
  'LS',
  'TodoWrite',
  'ToolSearch'
] as const

const READ_ONLY_ASK_REFUSAL =
  'This call needs a confirmation that no one can give in this run. Carry on without it, and do not retry it outside the sandbox.'

/** Claude still asks past the hook's allow (an unsandboxed retry, a safety check on a network
 *  path). A read-only run has no one to answer, and the model controls what raises those asks
 *  (`dangerouslyDisableSandbox`, the paths it reads), so every ask is refused, never approved. */
export function claudeReadOnlyAskRefusal(mode: ReadOnlySessionMode): string {
  return mode === 'look-around' ? READ_ONLY_ASK_REFUSAL : REPLY_ONLY_REFUSAL
}

/** An SDK hook beats the user's allow rules and full access, and covers MCP tools. */
function preToolUse(mode: ReadOnlySessionMode): HookCallback {
  return async (input) => {
    if (input.hook_event_name !== 'PreToolUse') {
      return {}
    }
    const answer =
      mode === 'look-around'
        ? lookAroundToolDecision(input.tool_name, input.tool_input)
        : { decision: 'deny' as const, reason: REPLY_ONLY_REFUSAL }
    return {
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: answer.decision,
        ...(answer.decision === 'deny' ? { permissionDecisionReason: answer.reason } : {})
      }
    }
  }
}

export const claudeReadOnlyPreToolUse: HookCallback = preToolUse('look-around')

export type ClaudeReadOnlyOptions = Pick<
  ClaudeAgentSdkOptions,
  'hooks' | 'disallowedTools' | 'tools' | 'strictMcpConfig' | 'settings' | 'persistSession'
>

/** A reply-only run also gets no built-in tools, no MCP servers from any config, none of the
 *  hooks the user's settings or plugins configure, and no saved transcript on disk. */
export function claudeReadOnlyOptions(
  mode: ReadOnlySessionMode = 'look-around'
): ClaudeReadOnlyOptions {
  const guarded = {
    hooks: { PreToolUse: [{ hooks: [preToolUse(mode)] }] },
    disallowedTools: [...LOOK_AROUND_DISALLOWED_TOOLS]
  }
  return mode === 'look-around'
    ? guarded
    : {
        ...guarded,
        tools: [],
        strictMcpConfig: true,
        settings: { disableAllHooks: true },
        persistSession: false
      }
}

/** Confined non-owner Claude session: zero built-in tools, policy + built-in disallowedTools,
 *  strict empty MCP config, disabled hooks, no transcript persistence, and PreToolUse deny-all. */
export function claudeConfinedNonOwnerOptions(
  policy: ResolvedTurnToolPolicy
): ClaudeReadOnlyOptions {
  const denyAll: HookCallback = async (input) => {
    if (input.hook_event_name !== 'PreToolUse') {
      return {}
    }
    return {
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: CONFINED_NON_OWNER_REFUSAL
      }
    }
  }
  const disallowedTools = Array.from(
    new Set([...CLAUDE_CONFINED_BUILTIN_DISALLOWED_TOOLS, ...policy.disallowedTools])
  )
  return {
    hooks: { PreToolUse: [{ hooks: [denyAll] }] },
    disallowedTools,
    tools: [],
    strictMcpConfig: true,
    settings: { disableAllHooks: true },
    persistSession: false
  }
}
