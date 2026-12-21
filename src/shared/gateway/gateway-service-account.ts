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
}

export type GatewayServiceAccountFailureReason =
  | 'off'
  | 'signed-out'
  | 'gateway-unauthorized'
  | 'device-unconfirmed'
  | 'forbidden'
  | 'rate-limited'
  | 'unreachable'

export type GatewayServiceAccountResult =
  | { ok: true; account: GatewayServiceAccount }
  | { ok: false; reason: GatewayServiceAccountFailureReason }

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
    priceLabel: typeof raw.priceLabel === 'string' ? raw.priceLabel.slice(0, 40) : ''
  }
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
    suspended: raw.suspended === true
  }
}
