// Host-process factory for `UcpService`, wiring Knotport Cloud auth, local SQLite bindings,
// and Timneh-style LAN node ID fallback for signed-out local publishing.
import { randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { cleanCloudServiceUrl } from '../../shared/network/cloud-service-url'
import {
  getKnotportCloudAuthConfig,
  isKnotportCloudDevAuthEnabled,
  isPackagedKnotportBuild
} from '../knotport-profiles/cloud-auth/profile-cloud-auth-config'
import { getKnotportProfileAuthStatusFromProfile } from '../knotport-profiles/cloud-auth/profile-cloud-auth-status'
import { runWithFreshKnotportCloudSession } from '../knotport-profiles/cloud-session/profile-cloud-session-refresh'
import { ensureActiveKnotportProfile } from '../knotport-profiles/profile-index-store'
import { getProfileUserDataPath } from '../knotport-profiles/profile-storage-paths'
import { mainSessionFetch } from '../network/main-session-fetch'
import type { SyncAuth } from '../people/people-sync-client'
import { resolveDesktopMandateDevice } from './desktop-ucp-mandate-device'
import { LocalResourceBindingsStore } from './local-resource-bindings'
import { createUcpCloudClient } from './ucp-cloud-client'
import { UcpNotSignedInError, UcpService } from './ucp-service'

const LOCAL_NODE_ID_FILE = 'ucp-local-node-id'
const LOCAL_BINDINGS_DB_FILE = 'ucp-local-bindings.sqlite'
const GRANTS_DIR = 'network-grants'
const LOCAL_NODE_ID_PATTERN = /^nd-[a-z0-9]{6,12}$/

function getOrCreateLocalNodeId(storageDir: string): string {
  const filePath = join(storageDir, LOCAL_NODE_ID_FILE)
  try {
    const existing = readFileSync(filePath, 'utf8').trim()
    if (LOCAL_NODE_ID_PATTERN.test(existing)) {
      return existing
    }
  } catch {
    // Missing or unreadable node ID file; generate a new stable ID below.
  }
  const suffix = Array.from(randomBytes(5), (byte) => byte.toString(36).padStart(2, '0'))
    .join('')
    .slice(0, 8)
  const created = `nd-${suffix}`
  try {
    mkdirSync(storageDir, { recursive: true })
    writeFileSync(filePath, `${created}\n`, 'utf8')
  } catch {
    // Non-fatal: keep the generated ID in memory if storage is read-only.
  }
  return created
}

export function resolveDesktopUcpPublicBaseUrl(
  env: NodeJS.ProcessEnv = process.env,
  packaged: boolean = isPackagedKnotportBuild()
): string | null {
  const configState = getKnotportCloudAuthConfig(env, packaged)
  if (configState.configured) {
    return configState.config.apiBaseUrl
  }
  const rawApiUrl = env.KNOTPORT_CLOUD_API_URL?.trim()
  if (!rawApiUrl) {
    return null
  }
  return cleanCloudServiceUrl(rawApiUrl, !packaged)
}

async function resolveDesktopUcpAuth(signal?: AbortSignal): Promise<SyncAuth> {
  const configState = getKnotportCloudAuthConfig()
  if (!configState.configured || isKnotportCloudDevAuthEnabled()) {
    throw new UcpNotSignedInError()
  }
  const userDataPath = getProfileUserDataPath()
  const active = ensureActiveKnotportProfile(userDataPath)
  const auth = getKnotportProfileAuthStatusFromProfile(active, userDataPath)
  if (auth.state !== 'connected' || auth.managedGate?.blocked || !auth.cloud) {
    throw new UcpNotSignedInError()
  }
  const result = await runWithFreshKnotportCloudSession(
    configState.config,
    active,
    userDataPath,
    async (session) => ({
      baseUrl: configState.config.apiBaseUrl,
      accessToken: session.accessToken
    }),
    { isWanted: () => !signal?.aborted }
  )
  if (result.status !== 'ok') {
    throw new UcpNotSignedInError()
  }
  return result.value
}

export function createDesktopUcpService(options?: {
  userDataPath?: string
  fetchImpl?: typeof globalThis.fetch
}): UcpService {
  const storageDir = options?.userDataPath ?? getProfileUserDataPath()
  mkdirSync(storageDir, { recursive: true })
  const bindings = new LocalResourceBindingsStore(join(storageDir, LOCAL_BINDINGS_DB_FILE))
  const fetchImpl = options?.fetchImpl ?? mainSessionFetch
  const cloud = createUcpCloudClient(fetchImpl)
  let cachedLocalNodeId: string | null = null

  return new UcpService({
    cloud,
    fetchImpl,
    bindings,
    resolveAuth: resolveDesktopUcpAuth,
    resolveMandateDevice: resolveDesktopMandateDevice,
    grantsDir: () => join(storageDir, GRANTS_DIR),
    resolvePublicBaseUrl: () => resolveDesktopUcpPublicBaseUrl() ?? '',
    resolveLocalNodeId: () => {
      if (!cachedLocalNodeId) {
        cachedLocalNodeId = getOrCreateLocalNodeId(storageDir)
      }
      return cachedLocalNodeId
    }
  })
}
