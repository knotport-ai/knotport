import { readInjectedBotToken } from '../../shared/agent-session/lifecycle/launch/agent-session-caller-env'
import { isStructuredWorkerHandle } from '../../shared/orchestration/workers/structured-worker-handle'
import type { CliCallerRole, CommandSpec } from './command-spec'

export const CLI_CALLER_ROLES: readonly CliCallerRole[] = ['bot', 'worker', 'operator']

/** Which discovery view fits this process. It picks what help lists, never what a command may do:
 *  the host still decides every call by the caller's verified identity. */
export function resolveCliCallerRole(
  env: Readonly<Record<string, string | undefined>> = process.env
): CliCallerRole {
  if (readInjectedBotToken(env) || env.KNOTPORT_BOT_ID?.trim()) {
    return 'bot'
  }
  return isStructuredWorkerHandle(env.KNOTPORT_TERMINAL_HANDLE?.trim()) ? 'worker' : 'operator'
}

/** Hidden commands stay off every list; role-scoped ones show only to their roles. */
export function isDiscoverableBy(
  spec: Pick<CommandSpec, 'hidden' | 'visibility'>,
  role: CliCallerRole
): boolean {
  return spec.hidden !== true && (spec.visibility === undefined || spec.visibility.includes(role))
}
