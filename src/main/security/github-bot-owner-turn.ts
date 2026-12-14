import type { SessionCapabilityTokenPayload } from './session-capability-token'
import type { GitHubBrokerPrincipal } from './github-broker-auth'
import type { GitHubBrokerRepositoryScope } from './github-broker-scope'

export type BotOwnerGithubIntent = {
  botId: string
  scope: GitHubBrokerRepositoryScope
  currentScope: () => GitHubBrokerRepositoryScope | undefined
}

type DirectSend = BotOwnerGithubIntent & { messageId: string; sessionId: string }

const pending = new Map<string, DirectSend>()
const children = new Map<string, BotOwnerGithubTurn>()
const capabilities = new Map<string, BotOwnerGithubTurn>()

/** Called after the host commits a direct Send from its authenticated desktop transport. */
export function recordBotOwnerGithubSend(
  sessionId: string,
  messageId: string,
  intent: BotOwnerGithubIntent
): void {
  pending.set(sessionId, { ...intent, messageId, sessionId })
}

export function hasBotOwnerGithubSend(sessionId: string, messageId: string): boolean {
  return pending.get(sessionId)?.messageId === messageId
}

export function discardBotOwnerGithubSend(sessionId: string, messageId: string): void {
  if (hasBotOwnerGithubSend(sessionId, messageId)) {
    pending.delete(sessionId)
  }
}

/** Only a new reservation can consume a committed Send. Recovery has no in-memory intent. */
export function reserveBotOwnerGithubTurn(
  sessionId: string,
  messageId: string | undefined,
  spawnToken: string,
  fence: number,
  grant: boolean
): BotOwnerGithubTurn | undefined {
  const intent = pending.get(sessionId)
  if (!intent || intent.messageId !== messageId) {
    return undefined
  }
  pending.delete(sessionId)
  if (!grant) {
    return undefined
  }
  children.get(sessionId)?.forget()
  const turn = new BotOwnerGithubTurn(intent, spawnToken, fence)
  children.set(sessionId, turn)
  return turn
}

export function botOwnerGithubChild(
  sessionId: string,
  fence: number
): BotOwnerGithubTurn | undefined {
  const child = children.get(sessionId)
  return child?.fence === fence && child.isolated ? child : undefined
}

export function botOwnerGithubLaunch(
  sessionId: string,
  spawnToken: string | null | undefined
): BotOwnerGithubTurn | undefined {
  const child = children.get(sessionId)
  return child && child.spawnToken === spawnToken && !child.signal.aborted ? child : undefined
}

export function liveBotOwnerGithubTurn(
  principal: GitHubBrokerPrincipal
): BotOwnerGithubTurn | undefined {
  const child = capabilities.get(principal.tokenId)
  return child?.permits(principal) ? child : undefined
}

export function botOwnerGithubDelegation(
  parent: SessionCapabilityTokenPayload
): { scope: GitHubBrokerRepositoryScope; isCurrent: () => boolean } | undefined {
  const turn = children.get(parent.sessionId)
  if (!turn?.permitsDelegation(parent)) {
    return undefined
  }
  return { scope: turn.scope, isCurrent: () => turn.permitsDelegation(parent) }
}

export function cancelBotOwnerGithubTurn(sessionId: string, turnId?: string): void {
  const child = children.get(sessionId)
  if (turnId === undefined) {
    pending.delete(sessionId)
  }
  if (child && (turnId === undefined || child.turnId === turnId)) {
    child.end()
  }
}

export function revokeBotOwnerGithubTurns(botId: string): void {
  for (const [sessionId, intent] of pending) {
    if (intent.botId === botId) {
      pending.delete(sessionId)
    }
  }
  for (const child of children.values()) {
    if (child.botId === botId) {
      child.end()
    }
  }
}

/** A single local app-server may use this lease for exactly one input. End never resets it. */
export class BotOwnerGithubTurn {
  private readonly abort = new AbortController()
  private connected = false
  private threadId: string | undefined
  private tokenId: string | undefined
  private parentId: string | undefined
  private commandParentId: string | undefined
  private observedTurnId: string | undefined
  private acknowledgedTurnId: string | undefined

  constructor(
    private readonly intent: DirectSend,
    readonly spawnToken: string,
    readonly fence: number
  ) {}

  get turnId(): string | undefined {
    return this.observedTurnId === this.acknowledgedTurnId ? this.acknowledgedTurnId : undefined
  }

  get messageId(): string {
    return this.intent.messageId
  }

  get sessionId(): string {
    return this.intent.sessionId
  }

  get botId(): string {
    return this.intent.botId
  }

  get scope(): GitHubBrokerRepositoryScope {
    return this.intent.scope
  }

  get isolated(): boolean {
    return this.connected
  }

  get signal(): AbortSignal {
    return this.abort.signal
  }

  claimConnection(): boolean {
    if (this.connected || this.signal.aborted || !this.tokenId) {
      this.end()
      return false
    }
    this.connected = true
    return true
  }

  issueToken(tokenId: string, parentId?: string): boolean {
    if (this.tokenId || this.signal.aborted) {
      this.end()
      return false
    }
    this.tokenId = tokenId
    this.parentId = parentId
    capabilities.set(tokenId, this)
    return true
  }

  beginInput(messageId: unknown, threadId: unknown): boolean {
    if (
      !this.connected ||
      this.signal.aborted ||
      this.threadId !== undefined ||
      messageId !== this.messageId ||
      typeof threadId !== 'string'
    ) {
      this.end()
      return false
    }
    this.threadId = threadId
    return true
  }

  acknowledgeInput(turnId: string | null): void {
    if (
      this.signal.aborted ||
      !turnId ||
      !this.threadId ||
      (this.observedTurnId !== undefined && turnId !== this.observedTurnId)
    ) {
      this.end()
      return
    }
    this.acknowledgedTurnId = turnId
  }

  observe(method: string, threadId: string | null, turnId: string | null): void {
    if (method === 'turn/started') {
      if (
        !turnId ||
        !this.threadId ||
        this.threadId !== threadId ||
        (this.acknowledgedTurnId && turnId !== this.acknowledgedTurnId) ||
        (this.observedTurnId && turnId !== this.observedTurnId)
      ) {
        this.end()
      } else {
        this.observedTurnId = turnId
      }
    } else if (method === 'turn/completed' || method === 'error') {
      this.end()
    }
  }

  private scopeIsCurrent(): boolean {
    const scope = this.scope
    if (this.signal.aborted || !this.turnId) {
      return false
    }
    try {
      const current = this.intent.currentScope()
      if (
        current?.repository !== scope.repository ||
        current.account !== scope.account ||
        current.botProjectId !== scope.botProjectId ||
        current.botGrantId !== scope.botGrantId
      ) {
        this.end()
        return false
      }
    } catch {
      this.end()
      return false
    }
    return children.get(this.sessionId) === this
  }

  bindCommandParent(parent: SessionCapabilityTokenPayload): void {
    if (!this.connected && !this.signal.aborted && this.matchesOwner(parent)) {
      this.commandParentId = parent.tokenId
    }
  }

  private matchesOwner(parent: SessionCapabilityTokenPayload): boolean {
    return (
      parent.sessionId === this.sessionId &&
      parent.principalKind === 'bot' &&
      parent.botId === this.botId &&
      parent.actsFor === 'owner' &&
      !parent.github &&
      !parent.tainted
    )
  }

  permitsDelegation(parent: SessionCapabilityTokenPayload): boolean {
    return (
      (this.parentId === parent.tokenId || this.commandParentId === parent.tokenId) &&
      this.matchesOwner(parent) &&
      this.scopeIsCurrent()
    )
  }

  permits(principal: GitHubBrokerPrincipal): boolean {
    const scope = this.scope
    return (
      this.scopeIsCurrent() &&
      this.tokenId === principal.tokenId &&
      this.sessionId === principal.sessionId &&
      this.botId === principal.botId &&
      principal.principalKind === 'bot' &&
      this.scope.repository === principal.github.repository &&
      scope.account === principal.github.account &&
      scope.botProjectId === principal.github.botProjectId &&
      scope.botGrantId === principal.github.botGrantId
    )
  }

  end(): void {
    if (this.tokenId) {
      capabilities.delete(this.tokenId)
    }
    this.abort.abort()
  }

  forget(): void {
    this.end()
    if (children.get(this.sessionId) === this) {
      children.delete(this.sessionId)
    }
  }
}
