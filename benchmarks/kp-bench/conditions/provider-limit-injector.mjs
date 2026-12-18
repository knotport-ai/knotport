// Makes a provider hit its usage limit mid-run through the seams Knotport already reads:
//   1. ProviderLimitLedger.record() (src/main/providers/failover/provider-limit-ledger.ts), the
//      cooldown store failover and worker starts consult;
//   2. a RateLimitState reading (the shape getUsageRateLimits().getState() returns) in which the
//      provider's window is spent and its live limit carries the same reset;
//   3. KNOTPORT_DEBUG_SIMULATE_PROVIDER_LIMIT, the existing verification hook that makes the named
//      agent refuse a chat's Nth send with its own limit words
//      (src/main/providers/failover/simulated-provider-limit.ts).

const CONDITION_KIND = 'provider-limit'
/** Agents the existing simulated-limit hook knows limit words for. */
export const SIMULATED_LIMIT_AGENTS = Object.freeze(['claude', 'codex', 'antigravity', 'gemini'])
/** RateLimitState keys for agents whose readings are keyed differently from the agent id. */
const READING_KEYS = { opencode: 'opencodeGo', opencode2: 'opencodeGo' }
const READING_PROVIDERS = { opencode: 'opencode-go', opencode2: 'opencode-go' }
const RATE_LIMIT_READING_KEYS = [
  'claude',
  'codex',
  'gemini',
  'opencodeGo',
  'kimi',
  'minimax',
  'grok',
  'antigravity',
  'cursor',
  'copilot',
  'zcode',
  'muse',
  'deepseek'
]
const SESSION_WINDOW_MINUTES = 300

function usageReading(agent, { usedPercent, resetsAt, now }) {
  return {
    provider: READING_PROVIDERS[agent] ?? agent,
    session: {
      usedPercent,
      windowMinutes: SESSION_WINDOW_MINUTES,
      resetsAt,
      resetDescription: null
    },
    weekly: null,
    updatedAt: now,
    error: null,
    status: 'ok'
  }
}

/**
 * A complete RateLimitState: `limited` agents have a spent session window and a live limit until
 * their reset, `healthy` agents report an authenticated reading with headroom.
 */
export function buildRateLimitState({ limited = {}, healthy = [], now = Date.now() } = {}) {
  const state = {
    liveLimits: {},
    minimaxCookieConfigured: false,
    minimaxApiKeyConfigured: false,
    opencodeGoApiKeyConfigured: false,
    grokAuthConfigured: false,
    cursorAuthConfigured: false,
    copilotAuthConfigured: false,
    claudeTarget: { runtime: 'host', wslDistro: null },
    codexTarget: { runtime: 'host', wslDistro: null },
    inactiveClaudeAccounts: [],
    inactiveCodexAccounts: []
  }
  for (const key of RATE_LIMIT_READING_KEYS) {
    state[key] = null
  }
  for (const agent of healthy) {
    state[READING_KEYS[agent] ?? agent] = usageReading(agent, {
      usedPercent: 20,
      resetsAt: now + SESSION_WINDOW_MINUTES * 60_000,
      now
    })
  }
  for (const [agent, until] of Object.entries(limited)) {
    state[READING_KEYS[agent] ?? agent] = usageReading(agent, {
      usedPercent: 100,
      resetsAt: until,
      now
    })
    state.liveLimits[agent] = { until, resetsAt: until }
  }
  return state
}

/**
 * The value for KNOTPORT_DEBUG_SIMULATE_PROVIDER_LIMIT that refuses the provider's Nth send,
 * where N is the condition's trigger turn (at least 1).
 */
export function simulatedProviderLimitEnv(condition) {
  if (!SIMULATED_LIMIT_AGENTS.includes(condition.provider)) {
    return {}
  }
  const sendIndex = Math.max(1, condition.at?.turn ?? 1)
  return { KNOTPORT_DEBUG_SIMULATE_PROVIDER_LIMIT: `${condition.provider}:quota@${sendIndex}` }
}

/**
 * Provider-limit controller. `fire()` records a quota on the ledger that resets after
 * cooldownSeconds; `rateLimitFetcher()` is a drop-in for the usage service's getState() that
 * reports the same limit (and every live ledger limit) next to healthy fallback readings.
 */
export class ProviderLimitInjector {
  constructor(condition, { ledger, clock = Date.now, healthyAgents = [] } = {}) {
    if (condition?.kind !== CONDITION_KIND) {
      throw new Error(`ProviderLimitInjector needs a ${CONDITION_KIND} condition`)
    }
    if (typeof ledger?.record !== 'function' || typeof ledger?.get !== 'function') {
      throw new Error('ProviderLimitInjector needs a ProviderLimitLedger (record/get)')
    }
    this.kind = CONDITION_KIND
    this.condition = condition
    this.ledger = ledger
    this.clock = clock
    this.healthyAgents = healthyAgents.filter((agent) => agent !== condition.provider)
    this.resetsAt = null
  }

  /** Environment for a harness child that should refuse with the provider's own limit words. */
  childEnv() {
    return simulatedProviderLimitEnv(this.condition)
  }

  async fire() {
    this.resetsAt = this.clock() + this.condition.cooldownSeconds * 1000
    const entry = this.ledger.record(this.condition.provider, 'quota', this.resetsAt)
    return {
      provider: this.condition.provider,
      reason: entry.reason,
      until: entry.until,
      resetsAt: this.resetsAt,
      affectedWorkers: this.condition.affectedWorkers ?? null
    }
  }

  /** The current reading, built from the ledger's live limits so both seams always agree. */
  rateLimitState() {
    const now = this.clock()
    const live = typeof this.ledger.liveLimits === 'function' ? this.ledger.liveLimits() : {}
    const limited = Object.fromEntries(
      Object.entries(live).map(([agent, limit]) => [agent, limit.until])
    )
    return buildRateLimitState({
      limited,
      healthy: this.healthyAgents.filter((agent) => !(agent in limited)),
      now
    })
  }

  /** Same contract as the usage service: `{ getState(): Promise<RateLimitState> }`. */
  rateLimitFetcher() {
    return { getState: async () => this.rateLimitState() }
  }

  /** A quota only ends at its reset; nothing else on the host was changed. */
  async dispose() {
    return { provider: this.condition.provider, resetsAt: this.resetsAt }
  }
}
