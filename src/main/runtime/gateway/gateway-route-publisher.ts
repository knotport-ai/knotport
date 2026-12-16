import type { GatewayRouteReport } from '../../../shared/gateway/gateway-account-v1'
import {
  connectorAccount,
  connectorAccountCloudCall
} from '../../connector-cloud/connector-token-mint'
import { getKnotportCloudAuthConfig } from '../../knotport-profiles/cloud-auth/profile-cloud-auth-config'
import { GatewayAccountClient } from './gateway-account-client'

const HEARTBEAT_MS = 60_000

/** Publishes the host's configured route to its account. No endpoints, keys or task events. */
export class GatewayRoutePublisher {
  private readonly abort = new AbortController()
  private readonly callWithAccount
  private heartbeat: ReturnType<typeof setInterval> | undefined
  private timer: ReturnType<typeof setTimeout> | undefined
  private active = false
  private pending = false
  private clearedAccount: string | null = null

  constructor(
    private readonly userDataPath: string,
    private readonly describe: () => Promise<GatewayRouteReport>
  ) {
    const auth = getKnotportCloudAuthConfig()
    this.callWithAccount = auth.configured
      ? connectorAccountCloudCall(auth.config, userDataPath)
      : null
  }

  start(): void {
    if (!this.callWithAccount || this.abort.signal.aborted || this.heartbeat) {
      return
    }
    this.heartbeat = setInterval(() => this.changed(), HEARTBEAT_MS)
    this.heartbeat.unref()
    this.changed()
  }

  changed(): void {
    if (!this.heartbeat || this.timer || this.abort.signal.aborted) {
      return
    }
    this.timer = setTimeout(() => {
      this.timer = undefined
      void this.publish()
    }, 500).unref()
  }

  close(): void {
    this.abort.abort()
    clearInterval(this.heartbeat)
    clearTimeout(this.timer)
  }

  private async publish(): Promise<void> {
    if (this.active) {
      this.pending = true
      return
    }
    this.active = true
    try {
      const account = connectorAccount(this.userDataPath)
      if (!account) {
        this.clearedAccount = null
        return
      }
      const report = await this.describe()
      if (report.route === null && this.clearedAccount === account) {
        return
      }
      if (report.route !== null) {
        this.clearedAccount = null
      }
      const result = await this.callWithAccount?.(async (token, origin, session) => {
        if (
          this.abort.signal.aborted ||
          connectorAccount(this.userDataPath) !== account ||
          session.identity?.userId !== account
        ) {
          return false
        }
        await new GatewayAccountClient(origin, token).reportRoute(report, this.abort.signal)
        return true
      })
      if (result?.status === 'ok' && result.value && report.route === null) {
        this.clearedAccount = account
      }
    } catch {
      // Older account servers, sign-out and network failures leave paired-host sync available.
    } finally {
      this.active = false
      if (this.pending) {
        this.pending = false
        this.changed()
      }
    }
  }
}
