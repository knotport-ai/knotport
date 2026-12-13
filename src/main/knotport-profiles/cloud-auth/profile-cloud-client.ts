import { mainSessionFetch } from '../../network/main-session-fetch'
import { cleanCloudServiceOrigin } from '../../../shared/network/cloud-service-url'
import { collectAuthorizedDesktopReport } from './desktop-client-report'
import type {
  KnotportCloudCapabilities,
  KnotportCloudOrgSummary,
  KnotportProfileCloudSummary
} from '../../../shared/knotport-profiles/knotport-profiles'
import {
  KNOTPORT_CLOUD_TEAM_SETTINGS,
  knotportCloudTeamPolicySchema
} from '../../../shared/knotport-profiles/knotport-cloud-team-policy'
import type { KnotportCloudAuthConfig } from './profile-cloud-auth-config'
import type { KnotportCloudAuthorizationCode } from './profile-cloud-pkce'
import type { KnotportCloudSession } from '../cloud-session/profile-cloud-session-store'
import {
  readConfirmedDesktopSession,
  type KnotportCloudSessionExchangeResponse
} from '../cloud-session/profile-cloud-session-exchange'
import { readWakeToken, wakeTokenRequest } from './profile-cloud-refresh-wake-token'
import { knotportCloudDeviceRegistration } from './profile-cloud-device-registration'
import { KnotportCloudRequestError, readCloudError } from './profile-cloud-request-error'

export {
  isAmbiguousCloudRequestFailure,
  KnotportCloudRequestError
} from './profile-cloud-request-error'

type ExchangeCodeArgs = KnotportCloudAuthorizationCode & {
  localProfileId: string
  /** Asks for a wake token beside the session (the invite wake). */
  machineId?: string | null
}

type CreateCloudProfileArgs = {
  orgId?: string
  name?: string
}

type SelectOrgResponse = {
  cloud: KnotportProfileCloudSummary
  organizations?: KnotportCloudOrgSummary[]
  capabilities: KnotportCloudCapabilities
}

type CapabilityRefreshResponse = {
  cloud?: KnotportProfileCloudSummary
  organizations?: KnotportCloudOrgSummary[]
  capabilities: KnotportCloudCapabilities
}

function assertString(value: unknown, field: string): string {
  if (typeof value !== 'string') {
    throw new Error(`invalid_knotport_cloud_${field}`)
  }
  const trimmed = value.trim()
  if (!trimmed) {
    throw new Error(`invalid_knotport_cloud_${field}`)
  }
  return trimmed
}

function optionalString(value: unknown): string | undefined {
  if (typeof value !== 'string') {
    return undefined
  }
  const trimmed = value.trim()
  return trimmed || undefined
}

function assertNumber(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`invalid_knotport_cloud_${field}`)
  }
  return value
}

function normalizeCapabilities(value: unknown): KnotportCloudCapabilities {
  if (!value || typeof value !== 'object') {
    return { flags: {}, refreshedAt: Date.now() }
  }
  const record = value as Record<string, unknown>
  const rawFlags = record.flags
  const flags: Record<string, boolean> = {}
  if (rawFlags && typeof rawFlags === 'object' && !Array.isArray(rawFlags)) {
    for (const [key, flag] of Object.entries(rawFlags)) {
      if (typeof flag === 'boolean') {
        flags[key] = flag
      }
    }
  }
  const consoleOrigin =
    typeof record.consoleOrigin === 'string'
      ? cleanCloudServiceOrigin(record.consoleOrigin, false)
      : null
  const teamPolicy =
    flags[KNOTPORT_CLOUD_TEAM_SETTINGS] === true
      ? knotportCloudTeamPolicySchema.safeParse(record.teamPolicy)
      : undefined
  return {
    flags,
    refreshedAt:
      typeof record.refreshedAt === 'number' && Number.isFinite(record.refreshedAt)
        ? record.refreshedAt
        : Date.now(),
    ...(consoleOrigin ? { consoleOrigin } : {}),
    ...(teamPolicy?.success ? { teamPolicy: teamPolicy.data } : {})
  }
}

function normalizeOrganizations(value: unknown): KnotportCloudOrgSummary[] | undefined {
  if (!Array.isArray(value)) {
    return undefined
  }
  const organizations: KnotportCloudOrgSummary[] = []
  for (const item of value) {
    if (!item || typeof item !== 'object') {
      continue
    }
    const record = item as Record<string, unknown>
    if (typeof record.orgId !== 'string' || typeof record.name !== 'string') {
      continue
    }
    const orgId = record.orgId.trim()
    const name = record.name.trim()
    if (!orgId || !name) {
      continue
    }
    organizations.push({
      orgId,
      name,
      role: typeof record.role === 'string' && record.role.trim() ? record.role.trim() : undefined
    })
  }
  return organizations
}

function normalizeCloudSummary(value: unknown): KnotportProfileCloudSummary {
  if (!value || typeof value !== 'object') {
    throw new Error('invalid_knotport_cloud_profile')
  }
  const record = value as Record<string, unknown>
  return {
    cloudProfileId: assertString(record.cloudProfileId, 'profile_id'),
    userId: assertString(record.userId, 'user_id'),
    email: assertString(record.email, 'email'),
    displayName: optionalString(record.displayName),
    activeOrgId: optionalString(record.activeOrgId),
    activeOrgName: optionalString(record.activeOrgName),
    linkedAt:
      typeof record.linkedAt === 'number' && Number.isFinite(record.linkedAt)
        ? record.linkedAt
        : Date.now()
  }
}

function normalizeSessionResponse(value: unknown): KnotportCloudSessionExchangeResponse {
  if (!value || typeof value !== 'object') {
    throw new Error('invalid_knotport_cloud_session')
  }
  const record = value as Record<string, unknown>
  const wakeToken = readWakeToken(record.wakeToken)
  const cloud = normalizeCloudSummary(record.cloud)
  const confirmedSession = readConfirmedDesktopSession(record.confirmedSession, cloud.userId)
  return {
    ...(wakeToken ? { wakeToken } : {}),
    ...(confirmedSession ? { confirmedSession } : {}),
    accessToken: assertString(record.accessToken, 'access_token'),
    refreshToken: assertString(record.refreshToken, 'refresh_token'),
    expiresAt: assertNumber(record.expiresAt, 'expires_at'),
    cloud,
    organizations: normalizeOrganizations(record.organizations),
    capabilities: normalizeCapabilities(record.capabilities)
  }
}

const CLOUD_REQUEST_TIMEOUT_MS = 30_000

// Two attempts plus the replay delay must settle inside the server's 60s rotation grace.
const CLOUD_REFRESH_TIMEOUT_MS = 20_000

type PostJsonOptions = {
  accessToken?: string
  timeoutMs?: number
  reportHeaders?: Record<string, string>
}

async function postJson<T>(url: string, body: unknown, options?: PostJsonOptions): Promise<T> {
  const response = await mainSessionFetch(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(options?.accessToken ? { authorization: `Bearer ${options.accessToken}` } : {}),
      ...options?.reportHeaders
    },
    body: JSON.stringify(body),
    // Redirects could leak rotating credentials; timeout bounds renderer IPC waits.
    redirect: 'error',
    signal: AbortSignal.timeout(options?.timeoutMs ?? CLOUD_REQUEST_TIMEOUT_MS)
  })
  if (!response.ok) {
    const { error, reason } = await readCloudError(response)
    throw new KnotportCloudRequestError(response.status, error, reason)
  }
  return (await response.json()) as T
}

export async function exchangeKnotportCloudAuthCode(
  config: KnotportCloudAuthConfig,
  args: ExchangeCodeArgs,
  options?: { canonicalHostKeyId: string }
): Promise<KnotportCloudSessionExchangeResponse> {
  const canonicalHostKeyId = options?.canonicalHostKeyId
  const device = await (canonicalHostKeyId
    ? knotportCloudDeviceRegistration(args, undefined, canonicalHostKeyId)
    : knotportCloudDeviceRegistration(args))
  if (canonicalHostKeyId && !device) {
    throw new Error('The original installation could not prove its device identity')
  }
  return normalizeSessionResponse(
    await postJson(config.sessionEndpoint, {
      code: args.code,
      codeVerifier: args.codeVerifier,
      nonce: args.nonce,
      redirectUri: args.redirectUri,
      state: args.state,
      localProfileId: args.localProfileId,
      ...wakeTokenRequest(args.machineId),
      // Every sign-in of this installation names the same key, so it stays the same device.
      ...device
    })
  )
}

export async function refreshKnotportCloudCapabilities(
  config: KnotportCloudAuthConfig,
  session: KnotportCloudSession
): Promise<CapabilityRefreshResponse> {
  const response = await postJson<{
    cloud?: unknown
    organizations?: unknown
    capabilities: unknown
  }>(config.capabilitiesEndpoint, {}, { accessToken: session.accessToken })
  return {
    cloud: response.cloud === undefined ? undefined : normalizeCloudSummary(response.cloud),
    organizations: normalizeOrganizations(response.organizations),
    capabilities: normalizeCapabilities(response.capabilities)
  }
}

export async function uploadDesktopReportAfterCapabilityRefresh(
  config: KnotportCloudAuthConfig,
  session: KnotportCloudSession,
  capabilities: KnotportCloudCapabilities
): Promise<void> {
  const reportHeaders = collectAuthorizedDesktopReport(capabilities, session.identity)
  if (reportHeaders) {
    await postJson(
      config.capabilitiesEndpoint,
      {},
      { accessToken: session.accessToken, reportHeaders }
    )
  }
}

/** `machineId` asks for a wake token beside the session (the invite wake). */
export async function refreshKnotportCloudSession(
  config: KnotportCloudAuthConfig,
  session: KnotportCloudSession,
  machineId?: string | null
): Promise<KnotportCloudSessionExchangeResponse> {
  return normalizeSessionResponse(
    await postJson(
      config.refreshEndpoint,
      { refreshToken: session.refreshToken, ...wakeTokenRequest(machineId) },
      { timeoutMs: CLOUD_REFRESH_TIMEOUT_MS }
    )
  )
}

export async function createKnotportCloudProfile(
  config: KnotportCloudAuthConfig,
  session: KnotportCloudSession,
  args: CreateCloudProfileArgs
): Promise<KnotportCloudSessionExchangeResponse> {
  return normalizeSessionResponse(
    await postJson(
      config.profileEndpoint,
      // The refresh token proves the long-lived sign-in, not just a short-lived access token.
      { orgId: args.orgId, name: args.name, refreshToken: session.refreshToken },
      { accessToken: session.accessToken }
    )
  )
}

export async function selectKnotportCloudOrg(
  config: KnotportCloudAuthConfig,
  session: KnotportCloudSession,
  orgId: string
): Promise<SelectOrgResponse> {
  const response = await postJson<{
    cloud: unknown
    organizations?: unknown
    capabilities: unknown
  }>(config.orgEndpoint, { orgId }, { accessToken: session.accessToken })
  return {
    cloud: normalizeCloudSummary(response.cloud),
    organizations: normalizeOrganizations(response.organizations),
    capabilities: normalizeCapabilities(response.capabilities)
  }
}

export async function revokeKnotportCloudSession(
  config: KnotportCloudAuthConfig,
  session: KnotportCloudSession
): Promise<void> {
  await postJson(
    config.logoutEndpoint,
    { refreshToken: session.refreshToken },
    { accessToken: session.accessToken }
  )
}
