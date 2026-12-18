import { setTimeout as delay } from 'node:timers/promises'
import type { PermissionMode } from '@anthropic-ai/claude-agent-sdk'
import { claudeBuildPermissionMode } from '../permissions/claude-plan-approval-mode'
import { recordClaudeBuildMode } from '../permissions/claude-permission-picks'
import {
  ClaudePermissionModeUnsettled,
  setClaudeAllowedPermissionMode
} from '../permissions/claude-permission-mode-ladder'
import type { ClaudeSession } from '../claude-structured-session-state'
import { waitForPromiseWithSignal } from '../../../../shared/concurrency/abort-signal-reason'

const CLAUDE_STARTUP_SETTINGS_WAIT_MS = 5_000

/** A failed switch leaves Claude's mode unknown, so the recorded fallback goes: the warning waits
 *  and the next input asks again. It fails the input only where the chat may still be in Plan,
 *  unless Claude accepted a step out of it, or where the chat picked the mode itself. */
export function writeClaudeBuildMode(
  session: ClaudeSession,
  timeoutMs: number | undefined,
  tolerate: boolean,
  holds: () => boolean
): Promise<PermissionMode | null> {
  return setClaudeAllowedPermissionMode(session, claudeBuildPermissionMode(session), {
    timeoutMs
  }).catch((error: unknown) => {
    if (!tolerate && !(error instanceof ClaudePermissionModeUnsettled)) {
      throw error
    }
    recordClaudeBuildMode(session, holds, null)
    return null
  })
}

/** A Full access chat's first send waits briefly for the startup settings read that says
 *  whether Claude allows it, so one write usually settles the mode. */
export async function waitForClaudeStartupSettings(
  session: ClaudeSession,
  signal: AbortSignal | undefined
): Promise<void> {
  if (
    session.launchIntent?.permissionMode === 'bypassPermissions' &&
    session.bypassDisabled === undefined &&
    !session.firstRootInit &&
    session.startupSettings
  ) {
    await waitForPromiseWithSignal(
      Promise.race([
        session.startupSettings,
        delay(CLAUDE_STARTUP_SETTINGS_WAIT_MS, undefined, { ref: false, signal })
      ]),
      signal
    )
  }
}
