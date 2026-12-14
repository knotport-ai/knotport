import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { githubBrokerRepository } from '../../shared/security/github-broker-contract'

export const SESSION_CAPABILITY_TOKEN_PREFIX = 'kp_sct_v1.'
export const DEFAULT_SESSION_CAPABILITY_TTL_MS = 12 * 60 * 60 * 1000
export const UNAUTHORIZED_AGENT_CALLER_CODE = 'UNAUTHORIZED_AGENT_CALLER'

export type SessionCapabilityPrincipalKind = 'bot' | 'worker' | 'automation'
export type SessionCapabilityActsFor = 'owner' | 'non_owner'

export type GitHubCapabilityRepository = {
  repository: string
  account?: string
}

export type SessionGitHubCapability = (
  | (GitHubCapabilityRepository & {
      botProjectId?: string
      botGrantId?: string
      workerDispatchId?: string
    })
  | {
      repositories: GitHubCapabilityRepository[]
      repository?: never
      account?: never
      botProjectId?: never
      botGrantId?: never
      workerDispatchId?: never
    }
) & {
  parentTokenId: string
  writable: boolean
}

export type SessionCapabilityTokenPayload = {
  principalKind: SessionCapabilityPrincipalKind
  sessionToolsOnly?: true
  botId: string
  sessionId: string
  actsFor: SessionCapabilityActsFor
  tainted: boolean
  issuedAt: number
  expiresAt: number
  tokenId: string
  gen: number
  github?: SessionGitHubCapability
}

export type IssueSessionCapabilityTokenInput = {
  principalKind: SessionCapabilityPrincipalKind
  sessionToolsOnly?: true
  botId: string
  sessionId: string
  actsFor: SessionCapabilityActsFor
  tainted?: boolean
  ttlMs?: number
  github?: SessionGitHubCapability
}

export type SessionCapabilityVerifyFailureReason =
  | 'missing'
  | 'invalid_format'
  | 'invalid_signature'
  | 'expired'
  /** The token ID or its issuing bot generation was revoked. */
  | 'revoked'

export type SessionCapabilityVerifyResult =
  | { ok: true; payload: SessionCapabilityTokenPayload }
  | { ok: false; reason: SessionCapabilityVerifyFailureReason }

const VALID_PRINCIPAL_KINDS: ReadonlySet<string> = new Set(['bot', 'worker', 'automation'])
const VALID_ACTS_FOR: ReadonlySet<string> = new Set(['owner', 'non_owner'])

function isGitHubCapabilityRepository(value: unknown): value is GitHubCapabilityRepository {
  return (
    value !== null &&
    typeof value === 'object' &&
    'repository' in value &&
    typeof value.repository === 'string' &&
    githubBrokerRepository(value.repository) === value.repository &&
    (!('account' in value) || value.account === undefined || typeof value.account === 'string')
  )
}

function isValidGitHubCapability(value: unknown): value is SessionGitHubCapability {
  return (
    value !== null &&
    typeof value === 'object' &&
    ('repositories' in value
      ? !('repository' in value) &&
        !('account' in value) &&
        !('botProjectId' in value) &&
        !('botGrantId' in value) &&
        !('workerDispatchId' in value) &&
        Array.isArray(value.repositories) &&
        value.repositories.every(isGitHubCapabilityRepository)
      : isGitHubCapabilityRepository(value) &&
        (!('workerDispatchId' in value) ||
          (!('botProjectId' in value) &&
            typeof value.workerDispatchId === 'string' &&
            value.workerDispatchId.startsWith('ctx_') &&
            value.workerDispatchId.length <= 128)) &&
        (!('botProjectId' in value)
          ? !('botGrantId' in value)
          : typeof value.botProjectId === 'string' &&
            value.botProjectId.length > 0 &&
            value.botProjectId.length <= 256 &&
            'botGrantId' in value &&
            typeof value.botGrantId === 'string' &&
            value.botGrantId.length > 0 &&
            value.botGrantId.length <= 36)) &&
    'parentTokenId' in value &&
    typeof value.parentTokenId === 'string' &&
    value.parentTokenId.length > 0 &&
    'writable' in value &&
    typeof value.writable === 'boolean'
  )
}

function isValidPayload(value: unknown): value is SessionCapabilityTokenPayload {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false
  }
  const obj = value as Record<string, unknown>
  return (
    typeof obj.principalKind === 'string' &&
    VALID_PRINCIPAL_KINDS.has(obj.principalKind) &&
    typeof obj.botId === 'string' &&
    obj.botId.trim().length > 0 &&
    typeof obj.sessionId === 'string' &&
    obj.sessionId.trim().length > 0 &&
    typeof obj.actsFor === 'string' &&
    VALID_ACTS_FOR.has(obj.actsFor) &&
    typeof obj.tainted === 'boolean' &&
    typeof obj.issuedAt === 'number' &&
    Number.isFinite(obj.issuedAt) &&
    typeof obj.expiresAt === 'number' &&
    Number.isFinite(obj.expiresAt) &&
    obj.expiresAt > obj.issuedAt &&
    typeof obj.tokenId === 'string' &&
    obj.tokenId.trim().length > 0 &&
    typeof obj.gen === 'number' &&
    Number.isInteger(obj.gen) &&
    obj.gen >= 0 &&
    (obj.github === undefined || isValidGitHubCapability(obj.github))
  )
}

export function isSessionCapabilityToken(token: string | undefined): token is string {
  return typeof token === 'string' && token.startsWith(SESSION_CAPABILITY_TOKEN_PREFIX)
}

/** HMAC-SHA256 signed, short-lived, per-bot revocable session capability token registry. */
export class SessionCapabilityTokenRegistry {
  private readonly secret: Buffer
  private readonly now: () => number
  private readonly botRevocationGeneration = new Map<string, number>()
  private readonly revokedTokenIds = new Set<string>()

  constructor(options?: { secret?: Buffer; now?: () => number }) {
    this.secret = options?.secret ?? randomBytes(32)
    this.now = options?.now ?? (() => Date.now())
  }

  issue(input: IssueSessionCapabilityTokenInput): {
    token: string
    payload: SessionCapabilityTokenPayload
  } {
    const botId = input.botId.trim()
    const sessionId = input.sessionId.trim()
    if (!botId || !sessionId) {
      throw new Error('Session capability token requires non-empty botId and sessionId')
    }
    const ttlMs = input.ttlMs ?? DEFAULT_SESSION_CAPABILITY_TTL_MS
    if (!Number.isFinite(ttlMs) || ttlMs <= 0) {
      throw new Error('Session capability token ttlMs must be positive')
    }
    const issuedAt = this.now()
    const payload: SessionCapabilityTokenPayload = {
      principalKind: input.principalKind,
      ...(input.sessionToolsOnly ? { sessionToolsOnly: true as const } : {}),
      botId,
      sessionId,
      actsFor: input.actsFor,
      tainted: input.tainted === true,
      issuedAt,
      expiresAt: issuedAt + Math.floor(ttlMs),
      tokenId: randomUUID(),
      gen: this.botRevocationGeneration.get(botId) ?? 0,
      ...(input.github ? { github: input.github } : {})
    }
    const encodedPayload = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url')
    const signature = this.sign(encodedPayload)
    return {
      token: `${SESSION_CAPABILITY_TOKEN_PREFIX}${encodedPayload}.${signature}`,
      payload
    }
  }

  verify(token: string | undefined): SessionCapabilityVerifyResult {
    if (!token || typeof token !== 'string') {
      return { ok: false, reason: 'missing' }
    }
    if (!token.startsWith(SESSION_CAPABILITY_TOKEN_PREFIX)) {
      return { ok: false, reason: 'invalid_format' }
    }
    const body = token.slice(SESSION_CAPABILITY_TOKEN_PREFIX.length)
    const dotIndex = body.indexOf('.')
    if (dotIndex <= 0 || dotIndex !== body.lastIndexOf('.')) {
      return { ok: false, reason: 'invalid_format' }
    }
    const encodedPayload = body.slice(0, dotIndex)
    const providedSig = body.slice(dotIndex + 1)
    if (!encodedPayload || !providedSig) {
      return { ok: false, reason: 'invalid_format' }
    }
    const expectedSig = this.sign(encodedPayload)
    const providedBuf = Buffer.from(providedSig, 'utf8')
    const expectedBuf = Buffer.from(expectedSig, 'utf8')
    if (providedBuf.length !== expectedBuf.length || !timingSafeEqual(providedBuf, expectedBuf)) {
      return { ok: false, reason: 'invalid_signature' }
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(Buffer.from(encodedPayload, 'base64url').toString('utf8'))
    } catch {
      return { ok: false, reason: 'invalid_format' }
    }
    if (!isValidPayload(parsed)) {
      return { ok: false, reason: 'invalid_format' }
    }
    const reason = this.expiredOrRevoked(parsed)
    return reason ? { ok: false, reason } : { ok: true, payload: parsed }
  }

  /** Recheck a payload already authenticated by this registry. This does not verify signatures. */
  expiredOrRevoked(payload: SessionCapabilityTokenPayload): 'expired' | 'revoked' | undefined {
    if (this.now() >= payload.expiresAt) {
      return 'expired'
    }
    if (
      this.revokedTokenIds.has(payload.tokenId) ||
      (payload.github && this.revokedTokenIds.has(payload.github.parentTokenId)) ||
      payload.gen < (this.botRevocationGeneration.get(payload.botId) ?? 0)
    ) {
      return 'revoked'
    }
    return undefined
  }

  /** Instantaneously invalidates all active tokens previously issued for `botId`. */
  revokeBotSessionTokens(botId: string): number {
    const normalized = botId.trim()
    if (!normalized) {
      return 0
    }
    const nextGen = (this.botRevocationGeneration.get(normalized) ?? 0) + 1
    this.botRevocationGeneration.set(normalized, nextGen)
    return nextGen
  }

  revokeSessionToken(tokenId: string): void {
    const normalized = tokenId.trim()
    if (normalized) {
      this.revokedTokenIds.add(normalized)
    }
  }

  resetForTests(): void {
    this.botRevocationGeneration.clear()
    this.revokedTokenIds.clear()
  }

  private sign(encodedPayload: string): string {
    return createHmac('sha256', this.secret)
      .update(`${SESSION_CAPABILITY_TOKEN_PREFIX}${encodedPayload}`)
      .digest('base64url')
  }
}

export const sessionCapabilityTokens = new SessionCapabilityTokenRegistry()

export function issueSessionCapabilityToken(input: IssueSessionCapabilityTokenInput): {
  token: string
  payload: SessionCapabilityTokenPayload
} {
  return sessionCapabilityTokens.issue(input)
}

export function verifySessionCapabilityToken(
  token: string | undefined
): SessionCapabilityVerifyResult {
  return sessionCapabilityTokens.verify(token)
}

export function revokeBotSessionTokens(botId: string): number {
  return sessionCapabilityTokens.revokeBotSessionTokens(botId)
}

export function revokeSessionToken(tokenId: string): void {
  sessionCapabilityTokens.revokeSessionToken(tokenId)
}
