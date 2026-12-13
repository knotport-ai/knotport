import { errorMessage } from '../../../../shared/errors/error-message'
import type { RuntimeTransportMetadata } from '../../../../shared/remote-runtime/bootstrap/runtime-bootstrap'
import { ensureDaemonSocketDir } from '../../../daemon/endpoint/publication/daemon-socket-endpoint-path'
import {
  clearActiveAgentBrokerEndpoint,
  getActiveAgentBrokerEndpoint,
  setActiveAgentBrokerEndpoint,
  clearActiveOwnerControlSocketPath,
  getActiveOwnerControlSocketPath,
  setActiveOwnerControlSocketPath
} from '../../../security/owner-control-socket-slot'
import type { RpcResponse } from '../core'
import type { RpcMessageContext } from '../transport'
import { UnixSocketTransport } from '../transports/unix-socket-transport'
import { createAgentBrokerTransportMetadata } from './runtime-rpc-socket-metadata'
import {
  createGithubGitHttpHandler,
  createGithubGitTransport,
  startGithubGitProxy
} from '../../../security/github-broker-git-transport'

export {
  clearActiveAgentBrokerEndpoint,
  getActiveAgentBrokerEndpoint,
  clearActiveOwnerControlSocketPath,
  getActiveOwnerControlSocketPath,
  setActiveOwnerControlSocketPath
}

export function attachSocketMessageHandler(
  transport: UnixSocketTransport,
  dispatch: (msg: string, context?: RpcMessageContext) => Promise<RpcResponse>,
  buildInternalError: (id: string, message: string) => RpcResponse
): void {
  transport.onMessage((msg, reply, context) => {
    void dispatch(msg, context)
      .then((response) => {
        reply(JSON.stringify(response))
      })
      .catch((error) => {
        let id = 'unknown'
        try {
          const parsed = JSON.parse(msg) as { id?: unknown }
          if (typeof parsed.id === 'string' && parsed.id.length > 0) {
            id = parsed.id
          }
        } catch {}
        reply(JSON.stringify(buildInternalError(id, errorMessage(error))))
      })
  })
}

/** Starts the dedicated restricted agent broker socket (`a-<pid>-<suffix>.sock`). */
export async function startAgentBrokerTransport(options: {
  userDataPath: string
  pid: number
  platform: NodeJS.Platform
  runtimeId: string
  keepaliveIntervalMs: number
  attachHandler: (transport: UnixSocketTransport) => void
  onFailure?: () => Promise<unknown>
  ownerControlSocketPath?: string | null
}): Promise<{ transport: UnixSocketTransport; meta: RuntimeTransportMetadata }> {
  let proxy: Awaited<ReturnType<typeof startGithubGitProxy>> | undefined
  try {
    const meta = createAgentBrokerTransportMetadata(
      options.userDataPath,
      options.pid,
      options.platform,
      options.runtimeId
    )
    if (meta.kind === 'unix') {
      ensureDaemonSocketDir(meta.endpoint)
    }
    const handleGit = meta.kind === 'unix' ? createGithubGitHttpHandler() : undefined
    if (handleGit && options.platform === 'darwin' && process.env.KNOTPORT_GITHUB_BROKER === '1') {
      proxy = await startGithubGitProxy(handleGit)
    }
    const transport = new UnixSocketTransport({
      endpoint: meta.endpoint,
      kind: meta.kind as 'unix' | 'named-pipe',
      keepaliveIntervalMs: options.keepaliveIntervalMs,
      ...(handleGit ? { githubGitTransport: createGithubGitTransport(handleGit) } : {}),
      onStop: proxy?.stop
    })
    options.attachHandler(transport)
    await transport.start()
    setActiveAgentBrokerEndpoint(meta.endpoint, proxy?.port)
    if (options.ownerControlSocketPath) {
      setActiveOwnerControlSocketPath(options.ownerControlSocketPath)
    }
    return { transport, meta }
  } catch (error) {
    await proxy?.stop().catch(() => {})
    await options.onFailure?.().catch(() => {})
    throw error
  }
}
