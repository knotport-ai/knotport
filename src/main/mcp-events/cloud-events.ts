// Follows the signed-in account's own event server: from each sign-in to its end, and never past it.
// An event only says that something changed. Whoever is told reads the current state again through the
// usual calls, so an event that is late, repeated or made up can neither show nor allow anything.
import { CoalescedNotice } from './coalesced-notice'
import { cloudEventServer, type CloudEventAccount } from './cloud-event-account'
import type { McpEventConnectionResolver } from './mcp-event-connection'
import { mcpEventErrorCategory } from './mcp-event-failure'
import type { McpEventInbox } from './mcp-event-inbox'
import type { McpEventStanding } from './mcp-event-source-runner'
import { MCP_EVENT_TIMING, mcpEventRetryDelayMs, pauseUnlessAborted } from './mcp-event-timing'
import type { McpEventSource } from './mcp-event-types'

export const CLOUD_NETWORK_EVENTS = [
  'knotport.network.negotiation.changed',
  'knotport.network.grant.changed'
] as const

const CONSUMER_ID = 'knotport-cloud:network-changed'
/** Older ones come as a gap, which asks for the same: read it again. */
const MAX_AGE_MS = 5 * 60_000
/** A burst of events is one more read at its end, not one for each. */
const NOTICE_GAP_MS = 1_000
/** Stopped until something changes; a new sign-in or start is reason enough to ask again. */
const REFUSED: ReadonlySet<McpEventStanding> = new Set([
  'forbidden',
  'paused',
  'not_found',
  'needs_sign_in'
])

export type CloudEventsDeps = {
  inbox: McpEventInbox
  /** Null is signed out, or blocked by the organization's policy. */
  account: () => Promise<CloudEventAccount | null>
  /** Whether that is still the host's sign-in, known at once. The same account signing in again is
   *  another one: what the last one was refused, or could not renew, says nothing about it. */
  holds: (account: CloudEventAccount) => boolean
  connections: (account: CloudEventAccount) => McpEventConnectionResolver
  /** Requests must not run ahead of the proxy settings. */
  whenNetworkReady: Promise<unknown>
  /** Quitting: nothing new starts. */
  isFenced?: () => boolean
  /** Off follows the sign-in and never connects. */
  enabled: boolean
  /** Negotiations or grants of the signed-in account changed, or may have. */
  onNetworkChanged: () => void
  /** Another sign-in, or none, is in place of the last one. Also told where events are off. */
  onAccountChanged: () => void
}

type SignIn = { account: CloudEventAccount; ending: AbortController }

export class CloudEvents {
  private readonly networkChanged = new CoalescedNotice(NOTICE_GAP_MS)
  private readonly standings = new Map<string, McpEventStanding>()
  private current: SignIn | null = null
  /** What was last known of who is signed in; undefined before it was first read. */
  private known: CloudEventAccount | null | undefined
  /** Numbers the readings of who is signed in: only the latest one counts. */
  private reading = 0
  private signingOut = false
  private ready = false
  private stopped = false

  constructor(private readonly deps: CloudEventsDeps) {
    this.networkChanged.on(deps.onNetworkChanged)
    void deps.whenNetworkReady.then(() => {
      this.ready = true
      this.signInChanged()
    })
  }

  /** Aborts when the present sign-in ends, before anything more is sent for it; null is signed out. */
  get signedIn(): AbortSignal | null {
    return this.current?.ending.signal ?? null
  }

  /** Whether changes are being told; otherwise whoever waits for one has to look now and then. */
  get following(): boolean {
    return CLOUD_NETWORK_EVENTS.every((name) => this.standings.get(name) === 'active')
  }

  onNetworkChanged(listener: () => void): () => void {
    return this.networkChanged.on(listener)
  }

  /** The host signed in, switched accounts, or renewed what it knows of one, which is also reason
   *  enough to ask again for what was refused. */
  accountChanged(): void {
    this.signInChanged()
    const { current } = this
    if (current && [...this.standings.values()].some((standing) => REFUSED.has(standing))) {
      this.begin(current)
    }
  }

  /** The sign-in or its organization's policy may have changed. One that no longer holds ends before
   *  anything is read; one that does, such as after its token was renewed, goes on. */
  signInChanged(): void {
    if (!this.ready || this.stopped || (this.current && this.deps.holds(this.current.account))) {
      return
    }
    this.end()
    if (!this.signingOut) {
      void this.takeUpSignIn()
    }
  }

  /** Before the session is revoked: from here on nothing is sent as the account that is leaving. */
  signOutStarted(): void {
    this.signingOut = true
    this.reading += 1
    this.end()
  }

  /** The sign-out ended, either way: the account may still be there. */
  signOutFinished(): void {
    this.signingOut = false
    this.accountChanged()
  }

  /** At quit. Not a sign-out: the inbox keeps the account's place for the next start. */
  stop(): void {
    this.stopped = true
    this.reading += 1
    this.current?.ending.abort()
    this.current = null
    this.standings.clear()
    this.networkChanged.stop()
  }

  private async takeUpSignIn(): Promise<void> {
    const reading = ++this.reading
    const found = await this.accountNow()
    // A later change, a sign-out or the quit has overtaken it.
    if (reading !== this.reading) {
      return
    }
    const account = found && this.deps.holds(found) ? found : null
    if (account && !this.deps.isFenced?.()) {
      this.current = { account, ending: new AbortController() }
      this.begin(this.current)
    }
    const { known } = this
    this.known = account
    if (
      known !== undefined &&
      (known?.profileId !== account?.profileId || known?.signIn !== account?.signIn)
    ) {
      this.deps.onAccountChanged()
    }
  }

  /** Nobody, rather than the last one known, when it cannot be read. */
  private async accountNow(): Promise<CloudEventAccount | null> {
    try {
      return await this.deps.account()
    } catch (error) {
      console.warn('[mcp-events] the Cloud sign-in was not read:', mcpEventErrorCategory(error))
      return null
    }
  }

  /** All of it before the first wait. */
  private end(): void {
    const { current } = this
    if (!current) {
      return
    }
    this.current = null
    current.ending.abort()
    this.standings.clear()
    this.networkChanged.clear()
    // Lets go of the credential the last one held.
    this.deps.inbox.connectWith('knotport-cloud', () => Promise.resolve(null))
    void this.deps.inbox
      .usePrincipal(cloudEventServer(current.account), null)
      .catch((error: unknown) =>
        console.warn('[mcp-events] a Cloud sign-out was not saved:', mcpEventErrorCategory(error))
      )
  }

  private begin({ account, ending: { signal } }: SignIn): void {
    if (this.deps.enabled) {
      void this.follow(account, signal)
    }
  }

  /** Until both subscriptions are held; from then on the inbox keeps them running. */
  private async follow(account: CloudEventAccount, signal: AbortSignal): Promise<void> {
    const { inbox, connections } = this.deps
    inbox.connectWith('knotport-cloud', connections(account))
    for (let failures = 0; !signal.aborted; failures += 1) {
      try {
        const source = await inbox.usePrincipal(cloudEventServer(account), account.userId)
        if (source && !signal.aborted) {
          await this.subscribe(source, signal)
        }
        return
      } catch (error) {
        if (signal.aborted) {
          return
        }
        console.warn(
          '[mcp-events] Knotport Cloud events could not be followed:',
          mcpEventErrorCategory(error)
        )
        const wait = mcpEventRetryDelayMs(MCP_EVENT_TIMING, failures, undefined, Math.random)
        await pauseUnlessAborted(wait, signal)
      }
    }
  }

  private async subscribe(source: McpEventSource, signal: AbortSignal): Promise<void> {
    const { inbox } = this.deps
    const known = await inbox.subscriptions(source)
    if (known.some(({ state }) => REFUSED.has(state))) {
      await inbox.sourceChanged(source, 'sign-in')
    }
    if (!source.enabled) {
      // On with the sign-in: the account's own server has no switch of its own.
      await inbox.setSourceEnabled(source, true)
    }
    const changed = (): void => {
      if (!signal.aborted) {
        this.networkChanged.notify()
      }
    }
    for (const eventName of CLOUD_NETWORK_EVENTS) {
      await inbox.acquire({
        source,
        eventName,
        consumerId: CONSUMER_ID,
        maxAgeMs: MAX_AGE_MS,
        onRow: changed,
        onStanding: (standing) => {
          if (signal.aborted) {
            return
          }
          this.standings.set(eventName, standing)
          if (standing === 'active') {
            // What changed before the server took the subscription comes as no event.
            changed()
          }
        }
      })
    }
  }
}
