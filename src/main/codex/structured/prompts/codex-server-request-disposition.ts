import type { ReadOnlySessionMode } from '../../../bots/bot-look-around-policy'
import { unwrapCodexPowerShell } from '../../../bots/bot-look-around-shell-syntax'
import { isSafeKnotportDiscoveryCommand } from '../../../bots/safe-knotport-discovery-command'
import type {
  CodexAppServerConnection,
  CodexAppServerServerRequest
} from '../../app-server/codex-app-server-connection-types'
import './codex-structured-prompt-replies'
import {
  CODEX_COMMAND_APPROVAL_METHOD,
  CODEX_FILE_CHANGE_APPROVAL_METHOD,
  CODEX_MCP_ELICITATION_METHOD,
  CODEX_USER_INPUT_METHOD,
  type CodexPromptRegistry,
  type CodexPendingPrompt
} from './codex-prompt-registry'
import { codexReadOnlyAnswer } from './codex-structured-read-only'

export const CODEX_PERMISSIONS_APPROVAL_METHOD = 'item/permissions/requestApproval'
export const CODEX_DYNAMIC_TOOL_CALL_METHOD = 'item/tool/call'
export const CODEX_AUTH_TOKEN_REFRESH_METHOD = 'account/chatgptAuthTokens/refresh'
export const CODEX_ATTESTATION_METHOD = 'attestation/generate'
export const CODEX_LEGACY_APPLY_PATCH_APPROVAL_METHOD = 'applyPatchApproval'
export const CODEX_LEGACY_EXEC_APPROVAL_METHOD = 'execCommandApproval'

export type CodexServerRequestDisposition =
  | { kind: 'prompt'; prompt: CodexPendingPrompt }
  | { kind: 'responded'; method: string }

type ResponseConnection = Pick<CodexAppServerConnection, 'respond' | 'respondWithError'>

function extractCommandForAutoApproval(params: unknown): unknown {
  if (typeof params !== 'object' || params === null || !('command' in params)) {
    return null
  }
  const command = params.command
  if (typeof command === 'string') {
    return (process.platform === 'win32' ? unwrapCodexPowerShell(command) : null) ?? command
  }
  return command
}

/** The command to run for someone the owner trusts, when that is all Codex asks for: in its own folder,
 *  and with no wider access for later commands. */
export function trustedCommandOf(
  request: CodexAppServerServerRequest,
  folder: string | null
): string | null {
  const { params } = request
  const command = extractCommandForAutoApproval(params)
  if (
    !folder ||
    request.method !== CODEX_COMMAND_APPROVAL_METHOD ||
    typeof command !== 'string' ||
    typeof params !== 'object' ||
    params === null ||
    ('additionalPermissions' in params && params.additionalPermissions) ||
    ('networkApprovalContext' in params && params.networkApprovalContext)
  ) {
    return null
  }
  const cwd = 'cwd' in params && params.cwd
  return !cwd || cwd === folder ? command : null
}

/** Every app-server request either becomes a durable prompt or receives a safe reply. */
export function disposeCodexServerRequest(
  registry: CodexPromptRegistry,
  connection: ResponseConnection,
  request: CodexAppServerServerRequest,
  readOnly: ReadOnlySessionMode | null = null,
  options?: {
    confined?: boolean
    memberTools?: boolean
    /** Checked by the caller: an ordinary command for someone the owner trusts. */
    trustedCommand?: boolean
    sessionId?: string
  }
): CodexServerRequestDisposition {
  // A read-only session's asks never become prompts: nobody is watching to answer them.
  const answer = readOnly ? codexReadOnlyAnswer(request, readOnly) : null
  if (answer) {
    if ('error' in answer) {
      connection.respondWithError(request.id, -32001, answer.error)
    } else {
      connection.respond(request.id, answer.result)
    }
    return { kind: 'responded', method: request.method }
  }
  // Auto-approve safe, single, unchained read-only Knotport discovery CLI commands; a session held to
  // someone else gets only the few that show nothing of the owner's.
  if (
    request.method === CODEX_COMMAND_APPROVAL_METHOD &&
    !readOnly &&
    (options?.trustedCommand === true ||
      isSafeKnotportDiscoveryCommand(extractCommandForAutoApproval(request.params), {
        confined: options?.confined === true,
        memberTools: options?.memberTools === true,
        readOnly: false,
        sessionId: options?.sessionId
      }))
  ) {
    connection.respond(request.id, { decision: 'accept' })
    return { kind: 'responded', method: request.method }
  }
  const prompt = registry.register(request)
  if (prompt) {
    return { kind: 'prompt', prompt }
  }

  switch (request.method) {
    case CODEX_COMMAND_APPROVAL_METHOD:
    case CODEX_FILE_CHANGE_APPROVAL_METHOD:
    case CODEX_USER_INPUT_METHOD:
      connection.respondWithError(
        request.id,
        -32001,
        `Knotport could not model ${request.method} as a durable prompt`
      )
      break
    case CODEX_MCP_ELICITATION_METHOD:
      // Tool-call approvals and server forms become prompts above; turn-less or unsupported ones don't.
      connection.respond(request.id, { action: 'decline', content: null, _meta: null })
      break
    case CODEX_PERMISSIONS_APPROVAL_METHOD:
      connection.respond(request.id, { permissions: {}, scope: 'turn', strictAutoReview: true })
      break
    case CODEX_DYNAMIC_TOOL_CALL_METHOD:
      connection.respond(request.id, { contentItems: [], success: false })
      break
    case CODEX_LEGACY_APPLY_PATCH_APPROVAL_METHOD:
    case CODEX_LEGACY_EXEC_APPROVAL_METHOD:
      connection.respond(request.id, { decision: 'abort' })
      break
    case CODEX_AUTH_TOKEN_REFRESH_METHOD:
      connection.respondWithError(
        request.id,
        -32001,
        'Knotport cannot refresh app-server auth tokens'
      )
      break
    case CODEX_ATTESTATION_METHOD:
      connection.respondWithError(request.id, -32001, 'Knotport did not negotiate attestation')
      break
    default:
      connection.respondWithError(
        request.id,
        -32000,
        `Knotport rejected unrecognized blocking request ${request.method}`
      )
  }
  return { kind: 'responded', method: request.method }
}
