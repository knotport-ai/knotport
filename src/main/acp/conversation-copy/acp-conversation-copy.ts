import { watchAcpStoreAccount } from '../session/start/acp-spawn-storage'
import { trackStorageCleanup } from '../session/start/acp-storage-cleanup'
import type { AcpCopyStore } from '../launch/acp-launch-contract'
import { agentConversationCopyRefusal } from '../../native-chat/conversation-adoption/agent-conversation-copy-error'
import type { StructuredAgentSessionConversationCopyInput } from '../../native-chat/agent-session-wire/providers/structured-agent-session-conversation-copy-input'
import { readOpenCodeForkCoverageViaWorker } from '../../ai-vault/scanners/opencode/reader-transport/session-scanner-opencode-sqlite-worker-spawn'
import type { NativeCopyCoverage } from '../../native-chat/agent-session-journal/context-epochs/journal-history-origin'
import { observeAcpForkSupport } from '../capabilities/acp-fork-support'
import { normalizeAgentProviderSession } from '../../../shared/agent-session/lifecycle/agent-session-resume'
import { OpenCodeCopyServerRouteError } from '../../../shared/agent-launch/startup/opencode-launch-command'
import {
  agentSessionAccountHomesEqual,
  type AgentSessionAccountHome
} from '../../../shared/agent-session/lifecycle/accounts/agent-session-account-home'
import { waitForPromiseWithSignal } from '../../../shared/concurrency/abort-signal-reason'
import type { AiVaultConversationCopy } from '../../../shared/ai-vault/resume/ai-vault-resume-preparation'
import { resolveSessionFilePath } from '../../native-chat/session-file-resolver'
import { resolveOmpSessionsDir } from '../../ai-vault/scanners/omp/omp-session-root'
import { AcpRpcError } from '../transport/acp-errors'
import { acpReleaseWithChild } from '../launch/acp-structured-launch-preparation'
import { acpAgentName } from '../session/acp-structured-agent-definitions'
import { acpClientInfo } from '../launch/acp-client-info'
import type { AcpStructuredConnection } from '../process/acp-structured-connection'
import type { AcpStructuredSessionAdapterDeps } from '../session/acp-structured-session-adapter-deps'
import { checkAcpLaunchVersion } from '../launch/acp-launch-version'
import { AgentCliInstallationError } from '../../native-chat/agent-launch/agent-cli-installation-error'
import { acpProcessCwd } from '../launch/acp-launch-invocation'
import type { AcpStructuredLaunch } from '../launch/acp-structured-launch-resolution'

class AcpCopyAccountMismatchError extends Error {
  constructor() {
    super('Select the account this chat uses before opening its copy in a CLI.')
  }
}

export const ACP_CONVERSATION_COPY_TIMEOUT_MS = 60_000

export async function copyAcpConversation(
  deps: Pick<
    AcpStructuredSessionAdapterDeps,
    'spec' | 'readLaunch' | 'resolveLaunchArgs' | 'connect' | 'logger' | 'dataDirectory'
  >,
  input: Pick<
    StructuredAgentSessionConversationCopyInput,
    'identity' | 'providerSessionId' | 'accountHome' | 'checkpoint'
  >,
  options: {
    timeoutMs?: number
    signal?: AbortSignal
    track: (connection: AcpStructuredConnection) => void
  }
): Promise<AiVaultConversationCopy & { coverage?: NativeCopyCoverage }> {
  const name = acpAgentName(deps.spec.agent)
  const timeout = AbortSignal.timeout(options.timeoutMs ?? ACP_CONVERSATION_COPY_TIMEOUT_MS)
  const signal = options.signal ? AbortSignal.any([timeout, options.signal]) : timeout
  let connection: AcpStructuredConnection | null = null
  let store: AcpCopyStore | undefined
  let watch: Awaited<ReturnType<typeof watchAcpStoreAccount>> | undefined
  let result: AiVaultConversationCopy
  let launchEnv: Record<string, string>
  let release: (() => Promise<void>) | undefined
  try {
    try {
      signal.throwIfAborted()
      deps.spec.assertCopyLaunchArgs?.(
        await waitForPromiseWithSignal(Promise.resolve(deps.resolveLaunchArgs?.() ?? []), signal)
      )
      signal.throwIfAborted()
      const reading = deps.readLaunch(input.identity)
      // An abort leaves the read running; whatever it then writes is released when it lands.
      reading.then(
        (late) => {
          if (signal.aborted) {
            void late.release?.().catch(() => undefined)
          }
        },
        () => undefined
      )
      const launch = await waitForPromiseWithSignal(reading, signal)
      launchEnv = launch.env
      release = launch.release
      signal.throwIfAborted()
      deps.spec.assertCopyLaunchArgs?.([], launch.prefixArgs)
      // The read skips the version check while the source chat's agent is kept, which can change
      // under it; the copy runs its own agent, so it always checks.
      await assertCopyCliVersion(deps.spec, launch, signal)
      signal.throwIfAborted()
      await assertCopyAccountSelected(deps, input.accountHome, launch.env, signal)
      signal.throwIfAborted()
      const processCwd = await waitForPromiseWithSignal(acpProcessCwd(launch), signal)
      signal.throwIfAborted()
      if (launch.spec.prepareCopyStore) {
        const prepared = await launch.spec.account.prepare?.(
          launch.env,
          launch.antigravityChatAuth,
          () => signal.throwIfAborted(),
          'chat',
          launch.envToDelete
        )
        watch = await watchAcpStoreAccount({
          ...launch,
          preparedAccount: prepared || launch.preparedAccount
        })
        const assertCurrent = () => {
          signal.throwIfAborted()
          if (watch?.expired()) {
            throw new Error('Antigravity login changed during copy')
          }
        }
        store = await launch.spec.prepareCopyStore({
          ...launch,
          accountHome: input.accountHome,
          dataDirectory: deps.dataDirectory,
          sessionId: input.identity.sessionId,
          providerSessionId: input.providerSessionId,
          assertCurrent
        })
        assertCurrent()
      }
      connection = acpReleaseWithChild(deps.connect, launch.release)(
        {
          command: launch.command,
          args: store?.args ?? launch.args,
          cwd: processCwd,
          env: launch.env,
          envToDelete: launch.envToDelete
        },
        { clientInfo: acpClientInfo(launch.spec) }
      )
      options.track(connection)
      if (store?.recordChild) {
        await waitForPromiseWithSignal(connection.spawned, signal)
        if (connection.pid === undefined) {
          throw new Error('Copy process has not started')
        }
        await store.recordChild(connection.pid)
      }
      const sessionId = await waitForPromiseWithSignal(
        forkAdvertised(
          connection,
          input.providerSessionId,
          launch.cwd,
          deps.spec.agent,
          store ? launch : undefined
        ),
        signal
      )
      await assertCopyAccountSelected(deps, input.accountHome, launch.env, signal)
      const providerSession = normalizeAgentProviderSession({ key: 'session_id', id: sessionId })
      if (!providerSession || providerSession.id !== sessionId) {
        throw new Error('The agent returned an invalid copied conversation identity.')
      }
      if (sessionId === input.providerSessionId) {
        throw new Error('The agent returned the original conversation instead of a copy.')
      }
      if (store) {
        if (!(await connection.close()) || !connection.exited) {
          throw new Error('Copy process has not exited')
        }
        signal.throwIfAborted()
        await store.finalize(sessionId)
      }
      const filePath =
        deps.spec.agent === 'omp'
          ? await resolveSessionFilePath(
              'omp',
              sessionId,
              {
                ompSessionsDir: resolveOmpSessionsDir({ env: launch.env })
              },
              signal
            )
          : undefined
      if (deps.spec.agent === 'omp' && !filePath) {
        throw new Error('OMP did not save the copied conversation in its pinned session directory.')
      }
      result = {
        sessionId,
        ...(filePath ? { filePath } : {})
      }
    } catch (error) {
      if (
        error instanceof AcpCopyAccountMismatchError ||
        error instanceof OpenCodeCopyServerRouteError ||
        error instanceof AgentCliInstallationError
      ) {
        throw error
      }
      throw new Error(
        error instanceof AcpRpcError && error.code === -32601
          ? `This ${name} version cannot copy a chat. Update ${name} to resume this chat in a new CLI.`
          : `${name} could not copy this chat.`,
        { cause: error }
      )
    }
    if (input.checkpoint && (deps.spec.agent === 'opencode' || deps.spec.agent === 'opencode2')) {
      try {
        const dbPath = deps.spec.transcriptImport?.conversationStore({
          accountHome: input.accountHome,
          launchEnv
        })
        if (!dbPath) {
          throw new Error('OpenCode conversation store is unavailable')
        }
        const ids = await readOpenCodeForkCoverageViaWorker(
          {
            dbPath,
            sessionId: result.sessionId,
            sourceSessionId: input.providerSessionId
          },
          signal
        )
        return { ...result, coverage: { unit: 'acp-user-message', ids } }
      } catch (error) {
        options.signal?.throwIfAborted()
        deps.logger?.warn('OpenCode fork coverage read failed', {
          scope: 'acp-conversation-copy',
          sessionId: result.sessionId,
          error
        })
        throw agentConversationCopyRefusal(
          'agent_session_identity_required',
          { reason: 'transcriptUnreadable' },
          `${name} could not read the copied chat. Check that its conversation store is available, then try again.`
        )
      }
    }
    return result
  } finally {
    watch?.stopWatching()
    if (!connection) {
      await store?.cleanup()
      await release?.().catch(() => undefined)
    } else if (
      !connection.exited &&
      (!(await connection.close().catch(() => false)) || (store && !connection.exited))
    ) {
      if (store) {
        const cleanup = store.cleanup
        connection.onExit(() => trackStorageCleanup(deps, input.identity.sessionId, cleanup()))
      }
      deps.logger?.warn('ACP conversation copy child exit is unproven; retained for cleanup', {
        scope: 'acp-conversation-copy',
        sessionId: input.identity.sessionId
      })
    } else if (store) {
      await store.cleanup()
    }
  }
}

async function forkAdvertised(
  connection: AcpStructuredConnection,
  sessionId: string,
  cwd: string,
  agent: string,
  launch?: AcpStructuredLaunch
): Promise<string> {
  const initialized = await connection.initialize()
  observeAcpForkSupport(agent, initialized)
  const { agentCapabilities } = initialized
  if (agentCapabilities?.sessionCapabilities?.fork == null) {
    throw new AcpRpcError(-32601, 'session/fork is not advertised')
  }
  if (launch?.spec.authMethodBeforeSession) {
    const method = launch.spec.authMethod?.({
      advertised: (initialized.authMethods ?? []).map((item) => item.id),
      env: launch.env,
      antigravityChatAuth: launch.antigravityChatAuth
    })
    if (method) {
      await connection.authenticate(method)
    }
  }
  return connection.forkSession(sessionId, cwd)
}

/** Recheck the selected account at fork boundaries. */
async function assertCopyAccountSelected(
  { spec, dataDirectory }: Pick<AcpStructuredSessionAdapterDeps, 'spec' | 'dataDirectory'>,
  home: AgentSessionAccountHome,
  launchEnv: Record<string, string>,
  signal: AbortSignal
): Promise<void> {
  if ('kind' in home && home.kind === 'opencode') {
    const resolving = spec.account.resolve({ launchEnv, stateDirectory: dataDirectory })
    const selected = await waitForPromiseWithSignal(resolving, signal)
    if (!agentSessionAccountHomesEqual(home, selected)) {
      throw new AcpCopyAccountMismatchError()
    }
  }
}

/** The copy runs its own agent: a downgraded CLI is named, not left to fail mid-copy. */
async function assertCopyCliVersion(
  spec: AcpStructuredSessionAdapterDeps['spec'],
  launch: Pick<AcpStructuredLaunch, 'command' | 'prefixArgs' | 'cwd' | 'env'>,
  signal: AbortSignal
): Promise<void> {
  const { command, prefixArgs, cwd, env } = launch
  const checking = checkAcpLaunchVersion(spec, { command, prefixArgs, cwd, env }, false)
  const version = await waitForPromiseWithSignal(checking, signal)
  if (version.status === 'tooOld') {
    throw AgentCliInstallationError.tooOld(spec.agent, version)
  }
}
