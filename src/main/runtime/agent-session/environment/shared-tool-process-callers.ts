// A chat whose tools run in a process other chats share gets a token in place of its identity. Tokens
// live only in memory: this run's, and, for a chat whose agent its daemon start keeps, that start's,
// which hands it back to a restarted app. Any other token from a closed chat or an earlier run names
// no one.
import { createHash, randomBytes } from 'node:crypto'
import { BOT_TOOLS_TOKEN_ENV } from '../../../../shared/agent-session/lifecycle/launch/agent-session-caller-env'
import {
  AGENT_CAPABILITY_TOKEN_ENV,
  AGENT_RPC_ENDPOINT_ENV
} from '../../../../shared/security/agent-capability-env'
import {
  revokeSessionToken,
  verifySessionCapabilityToken
} from '../../../security/session-capability-token'
import {
  reattachedBrokerEnv,
  refreshBrokerAuthInCaller,
  sharedToolProcessSessionEnv,
  type PublishSharedToolProcessSessionEnv
} from './shared-tool-process-session-env'
import type { ToolRelayFrontCaller } from '../../../daemon/protocol/daemon-tool-relay-front-protocol'
import {
  providerRelayFrontSpawnToken,
  stageProviderRelayFrontCaller
} from '../../../provider-relay/provider-relay-front-pins'

const callers = new Map<string, Readonly<Record<string, string>>>()

/** Each kept chat's caller, the one its daemon start holds for its agent's tools. */
const keptCallers = new Map<string, ToolRelayFrontCaller>()

const hashToken = (token: string): string => createHash('sha256').update(token).digest('hex')

/** A kept agent's caller, as its daemon start handed it back to this run. */
export function restoreKeptSharedToolCaller(chatKey: string, kept: ToolRelayFrontCaller): void {
  const replaced = keptCallers.get(chatKey)
  if (replaced && replaced.token !== kept.token) {
    callers.delete(hashToken(replaced.token))
  }
  const refreshedCaller = { ...kept.caller }
  delete refreshedCaller[AGENT_CAPABILITY_TOKEN_ENV]
  delete refreshedCaller[AGENT_RPC_ENDPOINT_ENV]
  const restored: ToolRelayFrontCaller = { ...kept, caller: refreshedCaller }
  keptCallers.set(chatKey, restored)
  callers.set(hashToken(restored.token), restored.caller)
}

/**
 * The chat's kept caller names no one from now on: its agent's relay was closed, or the daemon
 * start no longer holds it. With `token`, only while the chat's kept caller is still that one.
 */
export function forgetKeptSharedToolChat(chatKey: string, token?: string): void {
  const kept = keptCallers.get(chatKey)
  if (kept && (token === undefined || kept.token === token)) {
    keptCallers.delete(chatKey)
    callers.delete(hashToken(kept.token))
  }
}

/** The owner's grant was revoked: its kept chats' callers name no one from now on. */
export function forgetKeptSharedToolCallers(owner: string): void {
  for (const [chatKey, kept] of keptCallers) {
    if (kept.owner === owner) {
      keptCallers.delete(chatKey)
      callers.delete(hashToken(kept.token))
    }
  }
}

/** The caller identity a token was issued for; null for a token this run never issued or ended. */
export function sharedToolProcessCaller(token: string): Readonly<Record<string, string>> | null {
  return callers.get(hashToken(token)) ?? null
}

/** One launched child's token, from spawn until its process exits (`end`). */
export class SharedToolProcessSession {
  private publishing: Promise<void> | null = null
  private latestWithdraw: (() => Promise<void>) | null = null
  private providerSessionId: string | null = null
  private ended = false
  /** The chat whose daemon start keeps this token with its agent. */
  private keptFor: string | null = null
  /** Handed to the spawn, but the chat's kept caller only once this launch's agent started. */
  private pendingKeep: { chatKey: string; kept: ToolRelayFrontCaller } | null = null
  private readonly issuedTokenIds = new Set<string>()

  private constructor(
    private readonly token: string,
    private readonly key: string,
    private readonly caller: Record<string, string>,
    private readonly sealed: Readonly<Record<string, string>>,
    private readonly tools: Record<string, string | null>,
    private readonly publishSessionEnv: PublishSharedToolProcessSessionEnv,
    private readonly agentVersion: string | undefined
  ) {}

  /** A token for a launch whose tools run in a shared process; null for any other launch. */
  static forLaunch(
    spec: { sharedToolProcess?: { publishSessionEnv: PublishSharedToolProcessSessionEnv } },
    sealed: Readonly<Record<string, string>>,
    agentVersion?: string
  ): SharedToolProcessSession | null {
    if (!spec.sharedToolProcess) {
      return null
    }
    const token = randomBytes(32).toString('base64url')
    const { caller, tools } = sharedToolProcessSessionEnv(sealed, token)
    const key = hashToken(token)
    const session = new SharedToolProcessSession(
      token,
      key,
      caller,
      sealed,
      tools,
      spec.sharedToolProcess.publishSessionEnv,
      agentVersion
    )
    session.syncBrokerAuth()
    callers.set(key, session.caller)
    return session
  }

  /**
   * The chat's kept caller, for its agent its daemon start kept running: the same token its tools
   * already hold. Null when none is kept for the chat.
   */
  static reattached(
    spec: { sharedToolProcess?: { publishSessionEnv: PublishSharedToolProcessSessionEnv } },
    sealed: Readonly<Record<string, string>>,
    chatKey: string,
    agentVersion?: string,
    providerSessionId?: string
  ): SharedToolProcessSession | null {
    const kept = keptCallers.get(chatKey)
    if (!spec.sharedToolProcess || !kept) {
      return null
    }
    const env = reattachedBrokerEnv(chatKey, sealed)
    const { caller, tools } = sharedToolProcessSessionEnv(env, kept.token)
    const key = hashToken(kept.token)
    const session = new SharedToolProcessSession(
      kept.token,
      key,
      caller,
      env,
      tools,
      spec.sharedToolProcess.publishSessionEnv,
      agentVersion
    )
    session.syncBrokerAuth()
    const current = verifySessionCapabilityToken(caller[AGENT_CAPABILITY_TOKEN_ENV])
    if (current.ok) {
      session.issuedTokenIds.add(current.payload.tokenId)
    }
    callers.set(key, session.caller)
    session.keptFor = chatKey
    if (providerSessionId !== undefined) {
      session.providerSessionId = providerSessionId
      void session.ensurePublished(providerSessionId).catch(() => undefined)
    }
    return session
  }

  /**
   * Hands this token to the daemon start the chat's launch is pinned to, with the agent's spawn, so
   * a restarted app gets it back; false (it lives in this run only) when the launch has no front.
   */
  keepWith(chatKey: string, owner: string): boolean {
    const caller = callers.get(this.key) ?? this.caller
    const kept = { owner, token: this.token, caller: { ...caller } }
    const launch = { chatKey, spawnToken: providerRelayFrontSpawnToken(this.sealed) }
    if (this.ended || !stageProviderRelayFrontCaller(launch, kept)) {
      return false
    }
    // A reattach keeps the chat's kept caller as it is: the agent already holds that token.
    this.pendingKeep = { chatKey, kept }
    return true
  }

  /** This launch's own agent started: its token is the chat's kept caller from now on. */
  started(): void {
    const pending = this.pendingKeep
    this.pendingKeep = null
    if (!pending || this.ended) {
      return
    }
    keptCallers.set(pending.chatKey, pending.kept)
    this.keptFor = pending.chatKey
  }

  /** Another session took this launch's place (a reattach reuses its kept one): its token goes. */
  discard(): void {
    this.ended = true
    this.revokeTrackedCapabilityTokens()
    callers.delete(this.key)
    this.forgetKept()
  }

  /** `opened` once its session's tools have their identity. A chat that fails to publish keeps no
   *  identity and refuses; a bot's session doesn't start, since without its token it would pass as
   *  the owner, past the bot's own limits. */
  async publishFor<T extends { link?: { handle: { nativeId: string } } }>(opened: T): Promise<T> {
    await this.ensurePublished(opened.link?.handle.nativeId)
    return opened
  }

  /** Re-registers the in-memory caller, refreshes broker capability auth, and atomically rewrites the published identity file before a turn. */
  async ensurePublished(providerSessionId?: string): Promise<void> {
    if (this.ended) {
      return
    }
    this.syncBrokerAuth()
    callers.set(this.key, this.caller)
    const id = providerSessionId ?? this.providerSessionId ?? undefined
    if (id === undefined) {
      return
    }
    this.providerSessionId = id
    await this.publish(id)
  }

  private syncBrokerAuth(): void {
    const prevToken = this.caller[AGENT_CAPABILITY_TOKEN_ENV]
    refreshBrokerAuthInCaller(this.caller, this.sealed, this.issuedTokenIds)
    const nextToken = this.caller[AGENT_CAPABILITY_TOKEN_ENV]
    if (prevToken && nextToken && prevToken !== nextToken) {
      const prev = verifySessionCapabilityToken(prevToken)
      if (prev.ok) {
        revokeSessionToken(prev.payload.tokenId)
        this.issuedTokenIds.delete(prev.payload.tokenId)
      }
    }
    this.tools[AGENT_CAPABILITY_TOKEN_ENV] = nextToken ?? null
    this.tools[AGENT_RPC_ENDPOINT_ENV] = this.caller[AGENT_RPC_ENDPOINT_ENV] ?? null
  }

  private revokeTrackedCapabilityTokens(): void {
    for (const tokenId of this.issuedTokenIds) {
      revokeSessionToken(tokenId)
    }
    this.issuedTokenIds.clear()
  }

  private publish(providerSessionId: string): Promise<void> {
    const mustReach = this.sealed[BOT_TOOLS_TOKEN_ENV] !== undefined
    const start = (): Promise<(() => Promise<void>) | null> => {
      if (this.ended) {
        return Promise.resolve(null)
      }
      callers.set(this.key, this.caller)
      return this.publishSessionEnv({
        env: this.sealed,
        providerSessionId,
        values: this.tools,
        live: () => !this.ended,
        mustReach,
        ...(this.agentVersion ? { agentVersion: this.agentVersion } : {})
      })
    }
    const published = this.publishing ? this.publishing.then(start, start) : start()
    const tracked = published.then(
      async (withdraw) => {
        if (!withdraw) {
          return
        }
        if (this.ended) {
          await withdraw().catch((error: unknown) => {
            console.warn('[agent-session] Could not withdraw a shared tool process session', error)
          })
          return
        }
        this.latestWithdraw = withdraw
      },
      (error: unknown) => {
        console.warn('[agent-session] Could not give a shared tool process its session', error)
        if (mustReach) {
          throw error
        }
      }
    )
    const settled = tracked.catch(() => undefined)
    this.publishing = settled
    void settled.finally(() => {
      if (this.publishing === settled) {
        this.publishing = null
      }
    })
    return mustReach ? tracked : settled
  }

  end(): void {
    if (this.ended) {
      return
    }
    this.ended = true
    this.revokeTrackedCapabilityTokens()
    callers.delete(this.key)
    this.forgetKept()
    void this.withdrawPublished()
  }

  private forgetKept(): void {
    if (this.keptFor !== null && keptCallers.get(this.keptFor)?.token === this.token) {
      keptCallers.delete(this.keptFor)
    }
  }

  private async withdrawPublished(): Promise<void> {
    await this.publishing
    const withdraw = this.latestWithdraw
    this.latestWithdraw = null
    await withdraw?.().catch((error: unknown) => {
      console.warn('[agent-session] Could not withdraw a shared tool process session', error)
    })
  }
}
