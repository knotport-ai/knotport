import type {
  CodexAppServerConnection,
  CodexAppServerConnectionHandlers
} from './codex-app-server-connection-types'
import { awaitProviderChildSpawn, type ProviderChild } from '../../provider-process/provider-child'
import { CodexAppServerHandshakeExitUnprovenError } from './codex-app-server-handshake-exit-proof'
import {
  CodexAppServerTimeoutError,
  CodexAppServerUnsupportedError
} from './codex-app-server-session'

/** The caller owns the bound; null leaves cancellation to its startup signal. */
export async function initializeCodexAppServerConnection(
  connection: CodexAppServerConnection,
  timeoutMs: number | null
): Promise<void> {
  await connection.request(
    'initialize',
    {
      clientInfo: { name: 'knotport_desktop', title: 'Knotport', version: '0.0.0' },
      capabilities: {
        experimentalApi: true,
        requestAttestation: false,
        mcpServerOpenaiFormElicitation: false,
        // Lets a user thread in Full Access show an MCP server's form instead of Codex declining it.
        extensions: { 'openai/standard-form-input': {} }
      }
    },
    { timeoutMs }
  )
  connection.notify('initialized')
}

export async function finishCodexAppServerLaunch(
  connection: CodexAppServerConnection,
  child: ProviderChild,
  initialize: boolean,
  handlers: Pick<CodexAppServerConnectionHandlers, 'onSpawned'>,
  buildExitError: (cause: Error) => Error
): Promise<CodexAppServerConnection> {
  let handshaking = false
  try {
    await awaitProviderChildSpawn(child)
    if (child.pid !== undefined) {
      await handlers.onSpawned?.(child.pid)
    }
    if (initialize) {
      handshaking = true
      // The direct launch publishes the connection after initialization completes.
      await initializeCodexAppServerConnection(connection, 15_000)
    }
  } catch (error) {
    if ((await connection.close()) !== true) {
      throw new CodexAppServerHandshakeExitUnprovenError(connection, error)
    }
    throw !handshaking ||
      error instanceof CodexAppServerUnsupportedError ||
      error instanceof CodexAppServerTimeoutError
      ? error
      : buildExitError(error instanceof Error ? error : new Error(String(error)))
  }
  return connection
}
