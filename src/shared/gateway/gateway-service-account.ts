/** A plan of the gateway service, as its account endpoint describes it. */
export type GatewayServicePlan = {
  id: string
  name: string
  monthlyBytes: number
  rateBytesPerSec: number
  maxComputers: number
  maxPhonesPerComputer: number
  maxFileBytes: number
  paid: boolean
  /** What the plan costs, in the service's own words; empty when it has not said. */
  priceLabel: string
  /** Whether the service offers the plan; an account can sit on one that is not. */
  listed: boolean
}

export type GatewayMoreRequestStatus = 'pending' | 'granted' | 'declined'

/** The account's latest request for a larger allowance. Times are in milliseconds. */
export type GatewayMoreRequest = {
  status: GatewayMoreRequestStatus
  requestedAt: number
  decidedAt: number | null
  planId: string
  usedBytes: number
  computers: number
}

export type GatewayServiceQuotaState = 'ok' | 'soft' | 'over' | 'abuse'

export type GatewayServiceAccount = {
  plan: GatewayServicePlan
  plans: GatewayServicePlan[]
  /** Where the person changes plan; null while the service sells none. */
  upgradeUrl: string | null
  quotaState: GatewayServiceQuotaState
  monthUsedBytes: number
  computers: number
  /** The service is slowing everyone down to stay up. */
  degraded: boolean
  suspended: boolean
  moreRequest: GatewayMoreRequest | null
  /** Whether the service takes a request from this account right now. */
  canRequestMore: boolean
  /** When the current plan ends; null when it has no end. */
  planExpiresAt: number | null
  /** The plan carries no further computer. Also true when it is exactly full. */
  computerLimitReached: boolean
}

export type GatewayServiceAccountFailureReason =
  | 'off'
  | 'signed-out'
  | 'gateway-unauthorized'
  | 'device-unconfirmed'
  | 'forbidden'
  | 'rate-limited'
  /** The managed service has not opened yet. Trying again does not help. */
  | 'not-available'
  /** This computer cannot reach Knotport at all. */
  | 'offline'
  | 'unreachable'

export type GatewayServiceAccountResult =
  | { ok: true; account: GatewayServiceAccount }
  | { ok: false; reason: GatewayServiceAccountFailureReason }

/** Whether the managed service is open for use, judged without contacting it. */
export type GatewayServiceAvailability = 'available' | 'not-available' | 'unknown'

export type GatewayAllowanceRequestFailureReason =
  | GatewayServiceAccountFailureReason
  | 'requests-closed'
  | 'account-suspended'
  | 'cooldown'

export type GatewayAllowanceRequestResult =
  | { ok: true; moreRequest: GatewayMoreRequest; canRequestMore: boolean }
  | { ok: false; reason: GatewayAllowanceRequestFailureReason }

const MORE_REQUEST_STATUSES: readonly GatewayMoreRequestStatus[] = [
  'pending',
  'granted',
  'declined'
]

const QUOTA_STATES: readonly GatewayServiceQuotaState[] = ['ok', 'soft', 'over', 'abuse']

function count(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0
}

function plan(value: unknown): GatewayServicePlan | null {
  if (typeof value !== 'object' || value === null) {
    return null
  }
  const raw = value as Record<string, unknown>
  if (typeof raw.id !== 'string' || raw.id === '') {
    return null
  }
  return {
    id: raw.id,
    name: typeof raw.name === 'string' && raw.name !== '' ? raw.name.slice(0, 40) : raw.id,
    monthlyBytes: count(raw.monthlyBytes),
    rateBytesPerSec: count(raw.rateBytesPerSec),
    maxComputers: count(raw.maxHosts),
    maxPhonesPerComputer: count(raw.maxPhonesPerHost),
    maxFileBytes: count(raw.maxFileBytes),
    paid: raw.paid === true,
    priceLabel: typeof raw.priceLabel === 'string' ? raw.priceLabel.slice(0, 40) : '',
    listed: raw.listed !== false
  }
}

function moment(value: unknown): number | null {
  // Beyond this a Date is invalid, and formatting one throws.
  return typeof value === 'number' && value > 0 && value <= 8.64e15 ? value : null
}

function parseMoreRequest(value: unknown): GatewayMoreRequest | null {
  if (typeof value !== 'object' || value === null) {
    return null
  }
  const raw = value as Record<string, unknown>
  const status = MORE_REQUEST_STATUSES.find((known) => known === raw.status)
  const requestedAt = moment(raw.requestedAt)
  if (status === undefined || requestedAt === null) {
    return null
  }
  return {
    status,
    requestedAt,
    decidedAt: moment(raw.decidedAt),
    planId: typeof raw.planId === 'string' ? raw.planId : '',
    usedBytes: count(raw.usedBytes),
    computers: count(raw.computers)
  }
}

/** Reads the answer to a request for more, or null when it does not describe one. */
export function parseGatewayAllowanceAnswer(
  value: unknown
): { moreRequest: GatewayMoreRequest; canRequestMore: boolean } | null {
  if (typeof value !== 'object' || value === null) {
    return null
  }
  const raw = value as Record<string, unknown>
  const moreRequest = parseMoreRequest(raw.moreRequest)
  return moreRequest && { moreRequest, canRequestMore: raw.canRequestMore === true }
}

/** Reads the service's answer, trusting none of it: null when it does not describe an account. */
export function parseGatewayServiceAccount(value: unknown): GatewayServiceAccount | null {
  if (typeof value !== 'object' || value === null) {
    return null
  }
  const raw = value as Record<string, unknown>
  const current = plan(raw.plan)
  if (current === null) {
    return null
  }
  const plans = Array.isArray(raw.plans)
    ? raw.plans.map(plan).filter((entry): entry is GatewayServicePlan => entry !== null)
    : []
  const upgradeUrl =
    typeof raw.upgradeUrl === 'string' && /^https:\/\/[^\s]+$/.test(raw.upgradeUrl)
      ? raw.upgradeUrl
      : null
  return {
    plan: current,
    plans: plans.slice(0, 12),
    upgradeUrl,
    quotaState: QUOTA_STATES.includes(raw.quotaState as GatewayServiceQuotaState)
      ? (raw.quotaState as GatewayServiceQuotaState)
      : 'ok',
    monthUsedBytes: count(raw.monthUsedBytes),
    computers: count(raw.computers),
    degraded: raw.degraded === true,
    suspended: raw.suspended === true,
    moreRequest: parseMoreRequest(raw.moreRequest),
    canRequestMore: raw.canRequestMore === true,
    planExpiresAt: moment(raw.planExpiresAt),
    computerLimitReached: raw.computerLimitReached === true
  }
}
