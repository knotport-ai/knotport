import { randomUUID } from 'node:crypto'
import {
  GATEWAY_LEASE_RENEW_MS,
  type GatewayAccountDelivery,
  type GatewayAccountOpaqueEnvelope
} from '../../../shared/gateway/gateway-account-v1'
import {
  GatewayHeldEnvelopeSchema,
  GatewaySignedAlertSchema,
  type GatewayHeldEnvelope
} from '../../../shared/gateway/gateway-network-v1'
import type {
  GatewayForwardReceipt,
  GatewayPeerBody
} from '../../../shared/gateway/gateway-cloud-v1'
import { verifyGatewayAlertProof } from '../../../shared/gateway/gateway-alert-proof'
import type { GatewayCommandReceipt } from '../../../shared/gateway/gateway-v1'
import type { E2EEKeypair } from '../rpc/server/pairing/e2ee-keypair'
import { type GatewayAccountClient, GatewayAccountError } from './gateway-account-client'
import { openGatewayPeer, readGatewayPeerJson, sealGatewayPeer } from './gateway-cloud-crypto'
import type { GatewayCloudState } from './gateway-cloud-store'
import type { GatewayCloudEnrollment } from './gateway-cloud-enrollment'
import type { GatewayPendingAlert } from './gateway-alert-outbox'
import { gatewayAlertSigner } from './gateway-alert-signature'

const POLL_MS = 3_000
const PEER_REVOKE_AGE_MS = 24 * 60 * 60_000

type Options = {
  enrollment: GatewayCloudEnrollment
  key: E2EEKeypair
  client: (credential: string) => GatewayAccountClient
  now: () => number
  current: (state: GatewayCloudState) => boolean
  route: () => string | null
  release: (
    envelope: GatewayHeldEnvelope,
    stillAuthorized: () => boolean
  ) => Promise<Pick<GatewayCommandReceipt, 'status'>>
  alerts: () => {
    pending: (now: number, audience: string) => Promise<GatewayPendingAlert[]>
    acknowledge: (id: string, audience: string) => Promise<void>
  } | null
  allowAlert: (alert: GatewayPendingAlert) => boolean
  parallel: () => boolean
}

export class GatewayCloudDelivery {
  private readonly stop = new AbortController()
  private readonly signer
  private renewAt = 0
  private routeId: string | null = null
  private timer: ReturnType<typeof setTimeout> | undefined
  private pass: Promise<void> | undefined

  constructor(private readonly options: Options) {
    this.signer = gatewayAlertSigner(options.key.secretKey)
  }

  start(): void {
    this.wake()
  }

  close(): void {
    clearTimeout(this.timer)
    this.stop.abort()
  }

  wake(): void {
    clearTimeout(this.timer)
    if (!this.stop.signal.aborted && !this.pass) {
      this.pass = this.drain()
        .catch(() => {})
        .finally(() => {
          this.pass = undefined
          if (!this.stop.signal.aborted) {
            this.timer = setTimeout(() => this.wake(), POLL_MS).unref()
          }
        })
    }
  }

  async drain(): Promise<void> {
    await this.options.enrollment.ready()
    const state = this.options.enrollment.state
    if (!state || !this.isCurrent(state)) {
      return
    }
    const client = this.options.client(state.credential)
    let deliveries: GatewayAccountDelivery[]
    try {
      await this.renew(state, client)
      deliveries = await client.inbox(this.stop.signal)
    } catch (error) {
      if (error instanceof GatewayAccountError && error.status === 401) {
        await this.options.enrollment.deauthorize(state)
      }
      return
    }
    for (const delivery of deliveries) {
      if (!this.isCurrent(state)) {
        return
      }
      try {
        if (await this.receive(state, client, delivery)) {
          await client.acknowledge(delivery.envelopeId, this.stop.signal)
        }
      } catch {
        // An unacknowledged packet is released again. That must not block other sources' work.
      }
    }
    await this.sendAlerts(state, client).catch(() => {})
  }

  async forward(
    envelope: GatewayHeldEnvelope,
    stillAuthorized: () => boolean
  ): Promise<GatewayForwardReceipt> {
    const state = this.options.enrollment.state
    const now = this.options.now()
    if (
      !this.options.parallel() ||
      !state ||
      state.role !== 'cloud' ||
      state.pin?.peer.gatewayId !== envelope.gatewayId ||
      !this.isCurrent(state) ||
      !stillAuthorized() ||
      envelope.expiresAt <= now ||
      envelope.submittedAt > now
    ) {
      throw new Error('This gateway has no current route for that command.')
    }
    const sent = await this.sendPeer(
      state,
      { kind: 'command', wire: JSON.stringify(envelope) },
      envelope.clientOperationKey,
      envelope.expiresAt
    )
    if (!sent.held) {
      // The receipt has either already reached the authority or expired after a prior attempt.
      // In both cases the phone must reconcile through the authority's receipt stream.
      this.wake()
    }
    return {
      status: sent.held ? 'pending' : 'reconcile',
      targetGatewayId: envelope.gatewayId,
      clientOperationKey: envelope.clientOperationKey,
      expiresAt: envelope.expiresAt
    }
  }

  async sendPeerRevocation(state: GatewayCloudState): Promise<void> {
    if (state.pin && this.isCurrent(state)) {
      await this.sendPeer(
        state,
        { kind: 'revoke' },
        randomUUID(),
        this.options.now() + PEER_REVOKE_AGE_MS - POLL_MS
      )
    }
  }

  private isCurrent(state: GatewayCloudState): boolean {
    return (
      !this.stop.signal.aborted &&
      !state.revoked &&
      this.options.enrollment.state === state &&
      this.options.current(state)
    )
  }

  private async renew(state: GatewayCloudState, client: GatewayAccountClient): Promise<void> {
    const route = this.options.route()
    const now = this.options.now()
    if (route && (route !== this.routeId || now >= this.renewAt)) {
      const lease = await client.renew(route, this.stop.signal)
      if (lease.gatewayId !== state.gatewayId) {
        throw new Error('The account service returned a lease for another gateway.')
      }
      this.routeId = route
      this.renewAt = now + GATEWAY_LEASE_RENEW_MS
    } else if (!route) {
      this.routeId = null
    }
  }

  private async receive(
    state: GatewayCloudState,
    client: GatewayAccountClient,
    delivery: GatewayAccountDelivery
  ): Promise<boolean> {
    const { envelope } = delivery
    if ('gatewayId' in envelope) {
      return this.release(state, envelope)
    }
    const packet = this.openPeer(state, envelope)
    if (!packet) {
      return true
    }
    const { body } = packet
    switch (body.kind) {
      case 'revoke':
        await this.options.enrollment.acceptPeerRevocation(state)
        return true
      case 'command': {
        if (state.role !== 'mac') {
          return true
        }
        const command = GatewayHeldEnvelopeSchema.safeParse(readGatewayPeerJson(body.wire))
        return (
          !command.success ||
          command.data.expiresAt !== packet.header.expiresAt ||
          command.data.clientOperationKey !== packet.header.operationId ||
          this.release(state, command.data)
        )
      }
      case 'alert': {
        if (state.role !== 'cloud') {
          return true
        }
        const alert = GatewaySignedAlertSchema.safeParse(readGatewayPeerJson(body.wire))
        if (
          !alert.success ||
          alert.data.intent.installationId !== state.pin?.peer.gatewayId ||
          !verifyGatewayAlertProof(alert.data, state.pin.peer.alertSigningKey) ||
          alert.data.intent.eventId !== packet.header.operationId ||
          alert.data.intent.freshUntil !== packet.header.expiresAt
        ) {
          return true
        }
        if (!this.options.alerts()) {
          return false
        }
        await client.forwardAlert(body.wire, this.stop.signal)
        return true
      }
    }
  }

  private openPeer(state: GatewayCloudState, envelope: GatewayAccountOpaqueEnvelope) {
    const pin = state.pin
    if (!this.options.parallel() || !pin || envelope.expiresAt <= this.options.now()) {
      return null
    }
    const packet = openGatewayPeer(envelope, this.options.key, (source, link) =>
      source === pin.peer.gatewayId && link === pin.linkId ? pin.peer.alertSigningKey : undefined
    )
    return packet?.header.recipientGatewayId === state.gatewayId ? packet : null
  }

  private async release(state: GatewayCloudState, envelope: GatewayHeldEnvelope): Promise<boolean> {
    if (state.gatewayId !== envelope.gatewayId) {
      return true
    }
    const { status } = await this.options.release(envelope, () => this.isCurrent(state))
    return status !== 'pending' && status !== 'accepted'
  }

  private async sendAlerts(state: GatewayCloudState, client: GatewayAccountClient): Promise<void> {
    const source = this.options.alerts()
    if (!source) {
      return
    }
    const pending = await source.pending(this.options.now(), state.accountId)
    for (const item of pending) {
      if (!this.isCurrent(state)) {
        return
      }
      if (item.intent.freshUntil > this.options.now() && this.options.allowAlert(item)) {
        const signed = this.signer.sign(item.intent)
        const direct = client.alert(signed, this.stop.signal)
        const alternate =
          this.options.parallel() && state.role === 'mac' && state.pin
            ? this.sendPeer(
                state,
                { kind: 'alert', wire: JSON.stringify(signed) },
                item.intent.eventId,
                item.intent.freshUntil
              )
            : Promise.resolve()
        await Promise.all([direct, alternate.catch(() => {})])
      }
      if (!this.isCurrent(state)) {
        return
      }
      await source.acknowledge(item.intent.eventId, state.accountId)
    }
  }

  private sendPeer(
    state: GatewayCloudState,
    body: GatewayPeerBody,
    operationId: string,
    expiresAt: number
  ) {
    const pin = state.pin
    if (!pin || !this.isCurrent(state)) {
      throw new Error('The gateway forwarding route is not active.')
    }
    const envelope = sealGatewayPeer(
      {
        schemaVersion: 1,
        sourceGatewayId: state.gatewayId,
        recipientGatewayId: pin.peer.gatewayId,
        linkId: pin.linkId,
        operationId,
        expiresAt
      },
      body,
      this.options.key,
      pin.peer
    )
    if (envelope.ciphertext.length > 768 * 1024) {
      throw new Error('The command is too large for the alternate gateway route.')
    }
    return this.options.client(state.credential).enqueue(envelope, this.stop.signal)
  }
}
