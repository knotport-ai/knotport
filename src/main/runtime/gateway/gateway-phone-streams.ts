import { GATEWAY_LEASE_MS, type GatewayProbe } from '../../../shared/gateway/gateway-network-v1'
import type { GatewayCommandPrincipal } from './gateway-command-authority'
import type { GatewayShadowReader } from './gateway-shadow'
import { GatewayNetworkRefusal, gatewayGrantRefusal as refused } from './gateway-network-error'

const STREAM_CHECK_MS = 1_000
const STREAM_HEARTBEAT_MS = GATEWAY_LEASE_MS / 3
const MAX_STREAMS_PER_PHONE = 2

export class GatewayPhoneStreams {
  private readonly activeStreams = new Map<string, number>()

  constructor(
    private readonly reader: GatewayShadowReader,
    private readonly now: () => number
  ) {}

  connectedPhones(): number {
    return this.activeStreams.size
  }

  async open(
    after: Parameters<GatewayShadowReader['events']>[0],
    connectionSignal: AbortSignal,
    principal: GatewayCommandPrincipal,
    probe: () => GatewayProbe,
    emit: (frame: unknown) => void
  ): Promise<{ type: 'end' }> {
    const { deviceId } = principal.actor
    const active = this.activeStreams.get(deviceId) ?? 0
    if (active >= MAX_STREAMS_PER_PHONE) {
      throw new GatewayNetworkRefusal(
        'gateway_busy',
        'Too many gateway event streams for this phone.'
      )
    }
    this.activeStreams.set(deviceId, active + 1)
    const aborted = new AbortController()
    const signal = AbortSignal.any([connectionSignal, aborted.signal])
    let timer: ReturnType<typeof setTimeout> | undefined
    let renewAt = this.now()
    const check = () => {
      if (signal.aborted || !principal.isCurrentOwner()) {
        aborted.abort()
        return
      }
      if (this.now() >= renewAt) {
        emit({ type: 'lease', probe: probe() })
        renewAt = this.now() + STREAM_HEARTBEAT_MS
      }
      timer = setTimeout(() => {
        try {
          check()
        } catch {
          aborted.abort()
        }
      }, STREAM_CHECK_MS).unref()
    }
    try {
      check()
      for await (const frame of this.reader.events(after, signal)) {
        if (!principal.isCurrentOwner()) {
          throw refused()
        }
        emit(frame)
      }
      if (aborted.signal.aborted && !connectionSignal.aborted) {
        throw refused()
      }
      return { type: 'end' }
    } finally {
      clearTimeout(timer)
      const left = (this.activeStreams.get(deviceId) ?? 1) - 1
      if (left === 0) {
        this.activeStreams.delete(deviceId)
      } else {
        this.activeStreams.set(deviceId, left)
      }
    }
  }
}
