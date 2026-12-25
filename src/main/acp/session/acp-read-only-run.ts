// How a bot's look or prep run on an ACP agent is answered: nobody is watching it, so the host
// decides each request by the same rules every other agent's runs follow.
import type {
  RequestPermissionRequest,
  RequestPermissionResponse
} from '../generated/acp-protocol.generated'
import {
  codexCommandShells,
  lookAroundShellDecision,
  type ReadOnlySessionMode
} from '../../bots/bot-look-around-policy'
import { goalPrepEditsAllowed } from '../../bots/goals/goal-prep-policy'
import { denyAcpTextTaskPermission } from '../text-task/acp-text-task-policy'

export type AcpReadOnlyMode = Exclude<ReadOnlySessionMode, 'reply-only'>

const READ_KINDS: ReadonlySet<string> = new Set(['read', 'search', 'think'])

function commandOf(rawInput: unknown): unknown {
  if (typeof rawInput !== 'object' || rawInput === null) {
    return undefined
  }
  return 'command' in rawInput ? rawInput.command : 'cmd' in rawInput ? rawInput.cmd : undefined
}

async function allowed(
  { kind, rawInput, locations }: RequestPermissionRequest['toolCall'],
  mode: AcpReadOnlyMode,
  folder: string | undefined
): Promise<boolean> {
  if (kind && READ_KINDS.has(kind)) {
    return true
  }
  if (kind === 'execute') {
    return lookAroundShellDecision(commandOf(rawInput), codexCommandShells()).decision === 'allow'
  }
  return (
    mode === 'goal-prep' &&
    kind === 'edit' &&
    (await goalPrepEditsAllowed(
      (locations ?? []).map(({ path }) => path),
      folder
    ))
  )
}

/** Allowed once, never always: a standing grant would outlast the call that was checked. */
export async function acpReadOnlyPermission(
  request: RequestPermissionRequest,
  mode: AcpReadOnlyMode,
  folder: string | undefined
): Promise<RequestPermissionResponse> {
  const allow = request.options.find((option) => option.kind === 'allow_once')
  return allow && (await allowed(request.toolCall, mode, folder))
    ? { outcome: { outcome: 'selected', optionId: allow.optionId } }
    : denyAcpTextTaskPermission(request)
}
