// Shared deterministic destructive-action shell guard backed by `crates/knotport-guard`.
// Allows everyday Workspace-YOLO developer commands silently (~3ms) while intercepting
// destructive, obfuscated, or secret-exfiltrating shell invocations before execution.
import type { HookCallback } from '@anthropic-ai/claude-agent-sdk'
import {
  checkShellCommandWithGuard,
  type GuardBridgeOptions,
  type GuardExecCheckResult,
  type GuardExecPolicy
} from './knotport-guard-bridge'
import { isSessionTainted } from './taint-policy'

const SHELL_TOOL_NAMES: ReadonlySet<string> = new Set([
  'bash',
  'shell',
  'powershell',
  'execute_command',
  'run_command',
  'run_shell_command'
])

export type ShellToolGuardVerdict =
  | {
      action: 'allow'
      evaluation: GuardExecCheckResult | null
    }
  | {
      action: 'ask' | 'deny'
      rule: string
      reason: string
      evaluation: GuardExecCheckResult
    }

export function isShellToolName(toolName: string): boolean {
  return SHELL_TOOL_NAMES.has(toolName.trim().toLowerCase())
}

export function extractShellCommandFromToolInput(toolInput: unknown): string | null {
  if (typeof toolInput === 'string') {
    const trimmed = toolInput.trim()
    return trimmed.length > 0 ? trimmed : null
  }
  if (!toolInput || typeof toolInput !== 'object' || Array.isArray(toolInput)) {
    return null
  }
  const obj = toolInput as Record<string, unknown>
  for (const key of ['command', 'cmd', 'script']) {
    const val = obj[key]
    if (typeof val === 'string' && val.trim().length > 0) {
      return val.trim()
    }
  }
  return null
}

/**
 * Evaluates a tool invocation through `knotport-guard check-exec` when it is a shell tool.
 * Non-shell tools return `{ action: 'allow', evaluation: null }` immediately with zero overhead.
 */
export async function evaluateShellToolGuard(
  toolName: string,
  toolInput: unknown,
  policy: GuardExecPolicy = {},
  options?: GuardBridgeOptions
): Promise<ShellToolGuardVerdict> {
  if (!isShellToolName(toolName)) {
    return { action: 'allow', evaluation: null }
  }
  const command = extractShellCommandFromToolInput(toolInput)
  if (!command) {
    return { action: 'allow', evaluation: null }
  }
  const effectivePolicy: GuardExecPolicy = {
    ...policy,
    tainted:
      policy.tainted === true || (policy.sessionId ? isSessionTainted(policy.sessionId) : false)
  }
  const evaluation = await checkShellCommandWithGuard(command, effectivePolicy, options)
  if (evaluation.decision === 'allow_silently') {
    return { action: 'allow', evaluation }
  }
  if (evaluation.decision === 'deny') {
    return {
      action: 'deny',
      rule: evaluation.rule,
      reason: evaluation.reason,
      evaluation
    }
  }
  return {
    action: 'ask',
    rule: evaluation.rule,
    reason: evaluation.reason,
    evaluation
  }
}

/**
 * Creates a Claude Agent SDK `PreToolUse` hook that applies deterministic AST execpolicy checks
 * on shell invocations: everyday Workspace-YOLO commands pass silently (`{}`), while destructive
 * or exfiltration commands deterministically trigger `ask` or `deny`.
 */
export function createClaudeShellGuardPreToolUseHook(
  policy: GuardExecPolicy | (() => GuardExecPolicy) = {},
  options?: GuardBridgeOptions
): HookCallback {
  return async (input) => {
    if (input.hook_event_name !== 'PreToolUse') {
      return {}
    }
    const resolvedPolicy = typeof policy === 'function' ? policy() : policy
    const verdict = await evaluateShellToolGuard(
      input.tool_name,
      input.tool_input,
      resolvedPolicy,
      options
    )
    if (verdict.action === 'allow') {
      return {}
    }
    return {
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: verdict.action,
        permissionDecisionReason: `[knotport-guard:${verdict.rule}] ${verdict.reason}`
      }
    }
  }
}
