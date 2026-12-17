import { trackStorageCleanup } from './acp-storage-cleanup'
import {
  sharedLaunchAccountKey,
  type AcpStructuredLaunch
} from '../../launch/acp-structured-launch-resolution'
import { matchesSharedServerRetireIdentity } from '../../shared-server/acp-shared-server-key'
import type { AgentSessionAccountHome } from '../../../../shared/agent-session/lifecycle/accounts/agent-session-account-home'
import type { AcpSessionStore } from '../../launch/acp-launch-contract'
import { currentAcpLaunchAccount } from '../../launch/acp-structured-launch-preparation'
import type { AcpStructuredConnection } from '../../process/acp-structured-connection'
import type { AcpSpawnInput } from './acp-structured-spawn-types'

export async function watchAcpStoreAccount(account: AcpStructuredLaunch) {
  let revision: number | undefined
  let invalidated = false
  let releaseWatch: (() => void) | undefined
  let unsubscribe: (() => void) | undefined
  const stopWatching = () => {
    unsubscribe?.()
    releaseWatch?.()
  }
  const login = account.spec.launchAccount
  const key = sharedLaunchAccountKey(account)
  try {
    if (key === '') {
      const watch = login?.followDirectLogin?.()
      releaseWatch = watch?.release
      await watch?.ready
      revision = login?.directLoginRevision?.()
    }
    unsubscribe = login?.onSharedServersRetire?.((scope) => {
      if (matchesSharedServerRetireIdentity(key, key === '', scope)) {
        invalidated = true
      }
    })
    const expired = () => invalidated || (key === '' && revision !== login?.directLoginRevision?.())
    if (expired()) {
      throw new Error('Login changed before storage preparation')
    }
    return { expired, stopWatching }
  } catch (error) {
    stopWatching()
    throw error
  }
}

/** The slot belongs to startup until a process takes it. Never discard an open database. */
export function acpSpawnStorage({ launch, sessionId, deps, closedBeforeSpawn }: AcpSpawnInput) {
  const { spec } = launch
  let account = launch
  let store: AcpSessionStore | undefined
  let connected = false
  let watch: Awaited<ReturnType<typeof watchAcpStoreAccount>> | undefined
  return {
    async prepare(accountHome: AgentSessionAccountHome | undefined) {
      if (!spec.prepareSessionStore) {
        return
      }
      account = await currentAcpLaunchAccount(launch, closedBeforeSpawn)
      try {
        watch = await watchAcpStoreAccount(account)
        closedBeforeSpawn()
        store = await spec.prepareSessionStore({
          ...account,
          accountHome,
          sessionId,
          dataDirectory: deps.dataDirectory,
          resumeNativeId: launch.resume?.sessionId,
          assertCurrent: closedBeforeSpawn
        })
        store.loginInvalidated = watch.expired
      } catch (error) {
        await launch.release?.().catch(() => undefined)
        throw error
      }
      launch.args = store.args
      launch.preparedAccount = account.preparedAccount
      return store
    },
    async current() {
      const spawning = await currentAcpLaunchAccount(account, closedBeforeSpawn)
      if (store && (account !== spawning || store.loginInvalidated?.())) {
        throw new Error('Account changed during session preparation')
      }
      closedBeforeSpawn()
      return spawning
    },
    track(connection: AcpStructuredConnection) {
      if (!store) {
        return
      }
      connected = true
      const release = store.release
      connection.onExit(() => {
        watch?.stopWatching()
        trackStorageCleanup(deps, sessionId, release())
      })
    },
    async failed(error: unknown): Promise<never> {
      if (!connected) {
        watch?.stopWatching()
        await store?.release()
      }
      throw error
    }
  }
}
