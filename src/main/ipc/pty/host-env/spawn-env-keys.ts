import { KNOTPORT_AGENT_SESSION_ID_ENV } from '../../../../shared/agent-session/lifecycle/launch/agent-session-caller-env'
import { CLAUDE_HOOK_PLUGIN_DIR_ENV } from '../../../../shared/agent-hook-listener/providers/claude/claude-hook-plugin'
import { KNOTPORT_STRUCTURED_SESSION_ENV } from '../../../../shared/agent-launch/environment/structured-session-marker'
import {
  KNOTPORT_SCRUB_SAFE_LAUNCH_ENV,
  KNOTPORT_SCRUB_SAFE_PANE_ENV
} from '../../../../shared/agent-hook-listener/transport/agent-hook-scrub-safe-env'

export const AGENT_HOOK_RUNTIME_ENV_KEYS = [
  'KNOTPORT_AGENT_HOOK_PORT',
  'KNOTPORT_AGENT_HOOK_TOKEN',
  'KNOTPORT_AGENT_HOOK_ENV',
  'KNOTPORT_AGENT_HOOK_VERSION',
  'KNOTPORT_AGENT_HOOK_TRANSPORT',
  'KNOTPORT_AGENT_HOOK_ENDPOINT',
  CLAUDE_HOOK_PLUGIN_DIR_ENV,
  // Remove the reverted inherited path still present in older PTYs (#2778).
  'KNOTPORT_CLAUDE_AGENT_STATUS_SETTINGS'
] as const

export const AGENT_PANE_HOOK_ENV_KEYS = [
  'KNOTPORT_PANE_KEY',
  'KNOTPORT_TAB_ID',
  'KNOTPORT_WORKTREE_ID',
  'KNOTPORT_AGENT_LAUNCH_TOKEN',
  KNOTPORT_SCRUB_SAFE_PANE_ENV,
  KNOTPORT_SCRUB_SAFE_LAUNCH_ENV,
  ...AGENT_HOOK_RUNTIME_ENV_KEYS
] as const

// Inherited structured-session IDs would make every pane claim the parent orchestration caller.
export const KNOTPORT_AGENT_SESSION_CALLER_ENV_KEYS = [
  KNOTPORT_AGENT_SESSION_ID_ENV,
  KNOTPORT_STRUCTURED_SESSION_ENV
] as const
