import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

export const CHIEF_OF_STAFF_SCOPES = [
  'bots',
  'sessions',
  'activity',
  'connectors',
  'delegate'
] as const

export type ChiefOfStaffScope = (typeof CHIEF_OF_STAFF_SCOPES)[number]

export const BotChiefOfStaffScopesSchema = lazyZodSchema(() =>
  z.object({
    bots: z.boolean(),
    sessions: z.boolean(),
    activity: z.boolean(),
    connectors: z.boolean(),
    delegate: z.boolean()
  })
)

export type BotChiefOfStaffScopes = z.infer<typeof BotChiefOfStaffScopesSchema>

const BotChiefOfStaffConfigRawSchema = lazyZodSchema(() =>
  z.object({
    enabled: z.boolean(),
    scopes: BotChiefOfStaffScopesSchema,
    /** Defaults to true (read-only proactive scanning; external writes require explicit owner approval). */
    proactiveReadOnly: z.boolean().optional(),
    /** Always pin at the very top of the Bots list above regular and user-pinned bots. */
    pinnedAtTop: z.boolean().optional(),
    /** Enforce a single continuous session with no extra side chats (ignored for Chief-of-Staff bots). */
    singleSession: z.boolean().optional()
  })
)

export type BotChiefOfStaffConfig = z.infer<typeof BotChiefOfStaffConfigRawSchema>

/** Chief-of-Staff bots always allow multi-chat, clearing legacy singleSession: true records on load. */
export function normalizeChiefOfStaffConfig(config: BotChiefOfStaffConfig): BotChiefOfStaffConfig {
  if (config.enabled && config.singleSession === true) {
    return { ...config, singleSession: false }
  }
  return config
}

export const BotChiefOfStaffConfigSchema = lazyZodSchema(() =>
  BotChiefOfStaffConfigRawSchema.transform((config) => normalizeChiefOfStaffConfig(config))
)

export const DEFAULT_CHIEF_OF_STAFF_CONFIG: BotChiefOfStaffConfig = {
  enabled: true,
  scopes: {
    bots: true,
    sessions: true,
    activity: true,
    connectors: true,
    delegate: true
  },
  proactiveReadOnly: true,
  pinnedAtTop: true,
  singleSession: false
}

export const DISABLED_CHIEF_OF_STAFF_CONFIG: BotChiefOfStaffConfig = {
  enabled: false,
  scopes: {
    bots: false,
    sessions: false,
    activity: false,
    connectors: false,
    delegate: false
  },
  proactiveReadOnly: true
}

export type ChiefOfStaffSubject = {
  chiefOfStaff?: BotChiefOfStaffConfig
}

export function isChiefOfStaffBot(bot: ChiefOfStaffSubject | null | undefined): boolean {
  return bot?.chiefOfStaff?.enabled === true
}

export function isChiefOfStaffProactiveReadOnly(
  bot: ChiefOfStaffSubject | null | undefined
): boolean {
  return bot?.chiefOfStaff?.proactiveReadOnly !== false
}

export function isBotPinnedAtTop(bot: ChiefOfStaffSubject | null | undefined): boolean {
  if (!bot?.chiefOfStaff) {
    return false
  }
  return bot.chiefOfStaff.pinnedAtTop ?? bot.chiefOfStaff.enabled === true
}

export function isBotSingleSession(bot: ChiefOfStaffSubject | null | undefined): boolean {
  if (isChiefOfStaffBot(bot)) {
    return false
  }
  return bot?.chiefOfStaff?.singleSession === true
}

export type ChiefOfStaffTrustContext = {
  /** Caller must explicitly be verified as the local/host owner. */
  isOwner: boolean
  /** True if invoked from a shared group chat or multi-user thread. */
  isSharedGroup?: boolean
  /** True if invoked on behalf of an external peer or teammate. */
  isExternalPeer?: boolean
  /** True if invoked from an untrusted webhook or external trigger. */
  isUntrustedWebhook?: boolean
  /** True if invoked from an external/untrusted sandbox or plugin. */
  isExternalSandbox?: boolean
}

export type ChiefOfStaffDenialReason =
  | 'missing_bot'
  | 'untrusted_caller'
  | 'chief_of_staff_disabled'
  | 'scope_denied'

export type ChiefOfStaffAuthDecision =
  | { allowed: true }
  | { allowed: false; reason: ChiefOfStaffDenialReason }

export function isOwnerTrustedContext(
  trustContext: ChiefOfStaffTrustContext | null | undefined
): boolean {
  if (!trustContext) {
    return false
  }
  return (
    trustContext.isOwner === true &&
    trustContext.isSharedGroup !== true &&
    trustContext.isExternalPeer !== true &&
    trustContext.isUntrustedWebhook !== true &&
    trustContext.isExternalSandbox !== true
  )
}

/** Fail-closed authorization evaluator for Chief-of-Staff cross-bot/session/activity/connector operations. */
export function evaluateChiefOfStaffAuthorization(input: {
  bot: ChiefOfStaffSubject | null | undefined
  trustContext: ChiefOfStaffTrustContext | null | undefined
  scope: ChiefOfStaffScope
}): ChiefOfStaffAuthDecision {
  if (!input.bot) {
    return { allowed: false, reason: 'missing_bot' }
  }
  if (!isOwnerTrustedContext(input.trustContext)) {
    return { allowed: false, reason: 'untrusted_caller' }
  }
  if (input.bot.chiefOfStaff?.enabled !== true) {
    return { allowed: false, reason: 'chief_of_staff_disabled' }
  }
  if (input.bot.chiefOfStaff.scopes?.[input.scope] !== true) {
    return { allowed: false, reason: 'scope_denied' }
  }
  return { allowed: true }
}

export function isChiefOfStaffAuthorized(input: {
  bot: ChiefOfStaffSubject | null | undefined
  trustContext: ChiefOfStaffTrustContext | null | undefined
  scope: ChiefOfStaffScope
}): boolean {
  return evaluateChiefOfStaffAuthorization(input).allowed
}

const TOKEN_SECRET_PATTERNS: readonly RegExp[] = [
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
  /\b(?:sk|pk)_(?:live|test|proj|ant|or)_[A-Za-z0-9\-_]{10,}\b/g,
  /\bsk-[A-Za-z0-9\-_]{16,}\b/g,
  /\b(?:ghp|gho|ghu|ghs|ghr|github_pat)_[A-Za-z0-9_]{16,}\b/g,
  /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g,
  /\blina_api_[A-Za-z0-9]{16,}\b/g,
  /\bAIza[0-9A-Za-z\-_]{20,}\b/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bkp_sct_v1\.[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+\b/g,
  /\beyJ[A-Za-z0-9\-_]{10,}\.[A-Za-z0-9\-_]{10,}\.[A-Za-z0-9\-_]{10,}\b/g
]

const BEARER_SECRET_PATTERN = /\bBearer\s+[A-Za-z0-9\-._~+/]+=*/gi

const KEY_VALUE_SECRET_PATTERN =
  /\b(api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|password|passwd|secret[_-]?key|auth[_-]?token|token)\s*([:=])\s*(['"]?)[^\s'",;]{6,}\3/gi

/** Scrubs credential- and token-like substrings before returning text in Chief-of-Staff digests. */
export function redactChiefOfStaffText(text: string): string {
  let result = text.replace(BEARER_SECRET_PATTERN, 'Bearer [REDACTED]')
  for (const pattern of TOKEN_SECRET_PATTERNS) {
    result = result.replace(pattern, '[REDACTED]')
  }
  result = result.replace(
    KEY_VALUE_SECRET_PATTERN,
    (_match, keyName: string, separator: string) => `${keyName}${separator}[REDACTED]`
  )
  return result
}

export function boundedRedactedPreview(
  text: string | null | undefined,
  maxLength = 240
): string | null {
  if (!text) {
    return null
  }
  const cleaned = redactChiefOfStaffText(text).replace(/\s+/g, ' ').trim()
  if (!cleaned) {
    return null
  }
  return cleaned.length > maxLength ? `${cleaned.slice(0, maxLength - 1)}…` : cleaned
}
