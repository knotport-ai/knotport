import type { GatewayRouteReport } from '../../../shared/gateway/gateway-account-v1'
import { readExistingActiveKnotportProfile } from '../../knotport-profiles/profile-index-store'
import { connectorAccountCloudCall } from '../../connector-cloud/connector-token-mint'
import { getKnotportCloudAuthConfig } from '../../knotport-profiles/cloud-auth/profile-cloud-auth-config'
import { GatewayAccountClient, GatewayAccountError } from './gateway-account-client'

const HEARTBEAT_MS = 60_000
const DEBOUNCE_MS = 500
const UNSUPPORTED_STATUSES = new Set([404, 405, 501])

type AccountCloudCall = ReturnType<typeof connectorAccountCloudCall>

export type GatewayRoutePublisherOptions = {
  readAccount?: () => string | null | Promise<string | null>
  callWithAccount?: AccountCloudCall | null
  reportRoute?: (
    origin: string,
    token: string,
    report: GatewayRouteReport,
    signal: AbortSignal
  ) => Promise<void>
  heartbeatMs?: number
  debounceMs?: number
}

/** Publishes the host's configured route to its account. No endpoints, keys or task events. */
export class GatewayRoutePublisher {
  private readonly abort = new AbortController()
  private readonly readAccount: () => string | null | Promise<string | null>
  private readonly callWithAccount: AccountCloudCall | null
  private readonly sendReport: (
    origin: string,
    token: string,
    report: GatewayRouteReport,
    signal: AbortSignal
  ) => Promise<void>
  private readonly heartbeatMs: number
  private readonly debounceMs: number
  private started = false
  private retry = 1
  private heartbeat?: ReturnType<typeof setTimeout>
  private timer: ReturnType<typeof setTimeout> | undefined
  private active = false
  private pending = false
  private publishedAccount: string | null = null
  private clearedAccount: string | null = null
  private unsupportedAccount: string | null = null

  constructor(
    userDataPath: string,
    private readonly describe: () => Promise<GatewayRouteReport>,
    options: GatewayRoutePublisherOptions = {}
  ) {
    this.readAccount =
      options.readAccount ??
      (async () =>
        (await readExistingActiveKnotportProfile(userDataPath))?.profile.cloud?.userId ?? null)
    if (options.callWithAccount !== undefined) {
      this.callWithAccount = options.callWithAccount
    } else {
      const auth = getKnotportCloudAuthConfig()
      this.callWithAccount = auth.configured
        ? connectorAccountCloudCall(auth.config, userDataPath)
        : null
    }
    this.sendReport =
      options.reportRoute ??
      ((origin, token, report, signal) =>
        new GatewayAccountClient(origin, token).reportRoute(report, signal))
    this.heartbeatMs = options.heartbeatMs ?? HEARTBEAT_MS
    this.debounceMs = options.debounceMs ?? DEBOUNCE_MS
  }

  start(): void {
    if (!this.callWithAccount || this.abort.signal.aborted || this.started) {
      return
    }
    this.started = true
    this.changed()
  }

  changed(): void {
    if (!this.started || this.timer || this.abort.signal.aborted) {
      return
    }
    clearTimeout(this.heartbeat)
    this.timer = setTimeout(() => {
      this.timer = undefined
      void this.publish()
    }, this.debounceMs).unref()
  }

  close(): void {
    this.abort.abort()
    clearTimeout(this.heartbeat)
    clearTimeout(this.timer)
  }

  private async publish(): Promise<void> {
    if (this.active) {
      this.pending = true
      return
    }
    this.active = true
    let renewed = false
    try {
      const account = await this.readAccount()
      if (!account) {
        this.publishedAccount = null
        this.clearedAccount = null
        this.unsupportedAccount = null
        return
      }
      if (this.unsupportedAccount === account) {
        return
      }
      const report = await this.describe()
      if (report.route === null) {
        // Avoid startup PUT noise on hosts that never configured a cloud route in this session.
        if (this.publishedAccount !== account || this.clearedAccount === account) {
          return
        }
      } else {
        this.clearedAccount = null
      }
      const result = await this.callWithAccount?.(async (token, origin, session) => {
        if (
          this.abort.signal.aborted ||
          (await this.readAccount()) !== account ||
          session.identity?.userId !== account
        ) {
          return false
        }
        try {
          await this.sendReport(origin, token, report, this.abort.signal)
          return true
        } catch (error) {
          if (error instanceof GatewayAccountError && UNSUPPORTED_STATUSES.has(error.status)) {
            this.unsupportedAccount = account
            return false
          }
          throw error
        }
      })
      if (result?.status === 'ok' && result.value) {
        if (report.route === null) {
          this.clearedAccount = account
          this.publishedAccount = null
        } else {
          this.publishedAccount = account
          renewed = true
        }
      }
    } catch {
      // Older account servers, sign-out and network failures leave paired-host sync available.
    } finally {
      this.active = false
      if (this.pending) {
        this.pending = false
        this.changed()
      } else if (!this.abort.signal.aborted && !this.timer) {
        // Renew a live route on time. Signed-out, unsupported or failing accounts
        // back off until a route change interrupts the delay.
        const delay = renewed ? 1 : this.retry
        this.retry = renewed ? 1 : Math.min(8, delay * 2)
        this.heartbeat = setTimeout(() => this.changed(), this.heartbeatMs * delay).unref()
      }
    }
  }
}
