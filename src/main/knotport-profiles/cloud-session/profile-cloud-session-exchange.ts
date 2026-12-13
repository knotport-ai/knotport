import { z } from 'zod'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import { AccountIdSchema } from '../../../shared/conversations/people'
import type { KnotportCloudSession } from './profile-cloud-session-store'
import type {
  KnotportCloudCapabilities,
  KnotportCloudOrgSummary,
  KnotportProfileCloudSummary
} from '../../../shared/knotport-profiles/knotport-profiles'

export type KnotportCloudSessionExchangeResponse = {
  accessToken: string
  refreshToken: string
  expiresAt: number
  cloud: KnotportProfileCloudSummary
  organizations?: KnotportCloudOrgSummary[]
  capabilities: KnotportCloudCapabilities
  confirmedSession?: ConfirmedDesktopSession
  /** From a refresh that sent this install's machine id, on an auth service that issues it. */
  wakeToken?: KnotportCloudWakeToken
}

/** Opens the invite wake socket only; refused as any other token. */
export type KnotportCloudWakeToken = { token: string; expiresAt: number }

const ConfirmedSession = lazyZodSchema(() =>
  z.object({
    accountId: AccountIdSchema,
    deviceId: z.string().regex(/^[A-Za-z0-9_.:-]{1,128}$/),
    appSignInId: z.string().regex(/^[A-Za-z0-9_.:-]{1,128}$/)
  })
)

export type ConfirmedDesktopSession = Readonly<z.infer<typeof ConfirmedSession>>

export function readConfirmedDesktopSession(
  value: unknown,
  accountId: string | undefined
): ConfirmedDesktopSession | undefined {
  const parsed = ConfirmedSession.safeParse(value)
  return parsed.success && parsed.data.accountId === accountId ? parsed.data : undefined
}

export function sessionFromExchange(
  exchange: KnotportCloudSessionExchangeResponse,
  botWindowAdmission?: string
): KnotportCloudSession {
  return {
    accessToken: exchange.accessToken,
    refreshToken: exchange.refreshToken,
    expiresAt: exchange.expiresAt,
    organizations: exchange.organizations,
    capabilities: exchange.capabilities,
    identity: { userId: exchange.cloud.userId, cloudProfileId: exchange.cloud.cloudProfileId },
    confirmedSession: readConfirmedDesktopSession(exchange.confirmedSession, exchange.cloud.userId),
    wakeToken: exchange.wakeToken,
    ...(botWindowAdmission ? { botWindowAdmission } : {})
  }
}

export function rotatedCloudSessionTokens(
  current: KnotportCloudSession,
  response: KnotportCloudSessionExchangeResponse
) {
  const { identity, confirmedSession: prior } = current
  const confirmed = readConfirmedDesktopSession(response.confirmedSession, identity?.userId)
  return {
    accessToken: response.accessToken,
    refreshToken: response.refreshToken,
    expiresAt: response.expiresAt,
    wakeToken: response.wakeToken,
    confirmedSession:
      identity?.userId === response.cloud.userId &&
      identity?.cloudProfileId === response.cloud.cloudProfileId &&
      (!prior ||
        (prior.deviceId === confirmed?.deviceId && prior.appSignInId === confirmed?.appSignInId))
        ? confirmed
        : undefined
  }
}
