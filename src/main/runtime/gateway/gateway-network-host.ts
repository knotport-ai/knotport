import { z } from 'zod'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import { NODE_PAIRED_E2EE_PRIMITIVES } from '../../../shared/remote-runtime/e2ee/node/paired-e2ee-node-primitives'
import { openGatewayHeldCommand } from '../../../shared/gateway/gateway-held-seal'
import {
  GATEWAY_SCHEMA_VERSION,
  GatewayCommandSchema,
  type GatewaySnapshot
} from '../../../shared/gateway/gateway-v1'
import {
  GATEWAY_LEASE_MS,
  GATEWAY_MAX_HELD_AGE_MS,
  GATEWAY_UNKNOWN_OUTCOME_COPY,
  GatewayEventsRequestSchema,
  GatewayHeldEnvelopeSchema,
  GatewayNetworkReceiptSchema,
  GatewayReadRequestSchema,
  GatewaySubmitRequestSchema,
  isGatewayPhoneMethod,
  type GatewayHeldEnvelope,
  type GatewayProbe,
  type GatewayRouteAdvertisement
} from '../../../shared/gateway/gateway-network-v1'
import { sanitizeDeviceLabel } from '../../../shared/remote-runtime/pairing/device-key-proof'
import type { E2EEKeypair } from '../rpc/server/pairing/e2ee-keypair'
import type { E2EEAuthenticatedDevice } from '../rpc/server/mobile-e2ee-authenticated-device'
import type { GatewayCommandAuthority, GatewayCommandPrincipal } from './gateway-command-authority'
import type { GatewayShadowReader } from './gateway-shadow'
import { gatewayAlertSigner } from './gateway-alert-signature'
import {
  GatewayNetworkRefusal,
  gatewayGrantRefusal as refused,
  verifyGatewayVersion
} from './gateway-network-error'
import { GatewayPhoneStreams } from './gateway-phone-streams'
import {
  currentGatewayPhone,
  gatewayOwnerPrincipal,
  gatewayPhoneLabel,
  issueGatewayPhoneGrant,
  type GatewayPhoneRegistry
} from './gateway-phone-grant'

const AdminParams = lazyZodSchema(() =>
  z
    .object({
      schemaVersion: z.literal(GATEWAY_SCHEMA_VERSION),
      deviceId: z.string().min(1).max(512)
    })
    .strict()
)

const invalid = () =>
  new GatewayNetworkRefusal('gateway_invalid_request', 'The gateway request is invalid.')

type HostOptions = {
  keypair: E2EEKeypair
  registry: GatewayPhoneRegistry
  reader: GatewayShadowReader
  authority: GatewayCommandAuthority
  currentAccount: () => string | null
  displayName: () => string
  isServing: () => boolean
  selectSnapshot?: (snapshot: GatewaySnapshot) => GatewaySnapshot
  now?: () => number
}

type PhoneConnection = { device: E2EEAuthenticatedDevice; browser: boolean; signal: AbortSignal }

export class GatewayNetworkHost {
  private readonly streams: GatewayPhoneStreams
  private readonly now: () => number
  private readonly signingKey: string

  constructor(private readonly options: HostOptions) {
    this.now = options.now ?? Date.now
    this.streams = new GatewayPhoneStreams(options.reader, this.now)
    this.signingKey = gatewayAlertSigner(options.keypair.secretKey).signingKey
  }

  async admin(method: string, params: unknown): Promise<unknown> {
    verifyGatewayVersion(params)
    if (method === 'gateway.admin.release') {
      const envelope = GatewayHeldEnvelopeSchema.safeParse(params)
      if (!envelope.success) {
        throw invalid()
      }
      return this.releaseHeld(envelope.data)
    }
    if (method === 'gateway.admin.cancel') {
      const command = GatewayCommandSchema.safeParse(params)
      if (!command.success || command.data.type !== 'cancelPendingCommand') {
        throw invalid()
      }
      this.assertServing()
      const { cursor } = await this.options.reader.snapshot()
      const account = this.options.currentAccount()
      const id = gatewayOwnerPrincipal(cursor.sourceGatewayId, account)
      return this.submit(command.data, {
        id,
        actor: { accountId: id, deviceId: `desktop:${cursor.sourceGatewayId}` },
        channel: 'desktop',
        publishReceipt: true,
        isCurrentOwner: () => this.options.isServing() && this.options.currentAccount() === account
      })
    }
    const parsed = AdminParams.safeParse(params)
    if (!parsed.success) {
      throw invalid()
    }
    const { deviceId } = parsed.data
    const snapshot = await this.options.reader.snapshot()
    this.assertServing()
    if (method === 'gateway.admin.revoke') {
      return { revoked: this.options.registry.setGatewayGrant(deviceId, undefined) }
    }
    if (method !== 'gateway.admin.grant') {
      throw refused()
    }
    const grant = issueGatewayPhoneGrant(
      this.options.registry,
      deviceId,
      this.options.keypair.publicKeyB64,
      snapshot.cursor,
      gatewayOwnerPrincipal(snapshot.cursor.sourceGatewayId, this.options.currentAccount()),
      this.now()
    )
    if (!grant) {
      throw refused()
    }
    return grant
  }

  async advertisement(): Promise<GatewayRouteAdvertisement> {
    this.assertServing()
    const { cursor } = await this.options.reader.snapshot()
    return {
      schemaVersion: GATEWAY_SCHEMA_VERSION,
      gatewayId: cursor.sourceGatewayId,
      encryptionKey: this.options.keypair.publicKeyB64,
      alertSigningKey: this.signingKey
    }
  }

  async phone(
    method: string,
    params: unknown,
    connection: PhoneConnection,
    emit: (frame: unknown) => void
  ): Promise<unknown> {
    if (
      !isGatewayPhoneMethod(method) ||
      connection.browser ||
      connection.device.scope !== 'mobile' ||
      connection.device.deviceToken !== undefined ||
      connection.device.botShare ||
      connection.device.teammateView ||
      connection.device.parentDeviceId
    ) {
      throw refused()
    }
    verifyGatewayVersion(params)
    const snapshot = await this.options.reader.snapshot()
    const gatewayId = snapshot.cursor.sourceGatewayId
    const principal = this.principal(gatewayId, connection.device.deviceId, connection)
    switch (method) {
      case 'gateway.probe':
      case 'gateway.snapshot': {
        if (!GatewayReadRequestSchema.safeParse(params).success) {
          throw invalid()
        }
        return method === 'gateway.snapshot'
          ? (this.options.selectSnapshot?.(snapshot) ?? snapshot)
          : this.probe(gatewayId, snapshot.authorityEpoch, principal.grantId)
      }
      case 'gateway.events': {
        const input = GatewayEventsRequestSchema.safeParse(params)
        if (!input.success) {
          throw invalid()
        }
        if (
          input.data.after.sourceGatewayId === gatewayId &&
          input.data.after.sequence < principal.firstSequence
        ) {
          emit({ type: 'reset', reason: 'cursorExpired', cursor: snapshot.cursor })
          return { type: 'end' }
        }
        return this.streams.open(
          input.data.after,
          connection.signal,
          principal,
          () => this.probe(gatewayId, snapshot.authorityEpoch, principal.grantId),
          emit
        )
      }
      case 'gateway.submit': {
        const input = GatewaySubmitRequestSchema.safeParse(params)
        if (!input.success) {
          throw invalid()
        }
        const data = input.data
        if (data.delivery === 'held') {
          if (data.envelope.deviceId !== connection.device.deviceId) {
            throw refused()
          }
          return this.releaseHeld(data.envelope, connection)
        }
        if (data.command.expiresAt > this.now() + GATEWAY_MAX_HELD_AGE_MS) {
          throw invalid()
        }
        return this.submit(data.command, principal)
      }
    }
  }

  async releaseHeld(envelope: GatewayHeldEnvelope, connection?: PhoneConnection) {
    const snapshot = await this.options.reader.snapshot()
    const gatewayId = snapshot.cursor.sourceGatewayId
    const principal = this.principal(gatewayId, envelope.deviceId, connection)
    if (envelope.gatewayId !== gatewayId || envelope.grantId !== principal.grantId) {
      throw refused()
    }
    const now = this.now()
    if (
      envelope.submittedAt > now ||
      envelope.expiresAt <= envelope.submittedAt ||
      envelope.expiresAt - envelope.submittedAt > GATEWAY_MAX_HELD_AGE_MS
    ) {
      throw invalid()
    }
    const opened = openGatewayHeldCommand(
      NODE_PAIRED_E2EE_PRIMITIVES,
      this.options.keypair,
      envelope,
      principal.phoneKey
    )
    if (!opened) {
      throw refused()
    }
    return this.submit(opened.command, principal)
  }

  private async submit(
    command: Parameters<GatewayCommandAuthority['submit']>[0],
    principal: GatewayCommandPrincipal
  ) {
    const receipt = await this.options.authority.submit(command, principal)
    return GatewayNetworkReceiptSchema.parse(
      receipt.status === 'outcomeUnknown'
        ? {
            ...receipt,
            guidance: GATEWAY_UNKNOWN_OUTCOME_COPY.replace(
              '<Mac name>',
              sanitizeDeviceLabel(this.options.displayName(), 'this computer')
            )
          }
        : receipt
    )
  }

  private principal(gatewayId: string, deviceId: string, connection?: PhoneConnection) {
    this.assertServing()
    const { registry, keypair, currentAccount, isServing } = this.options
    const account = currentAccount()
    const accountId = gatewayOwnerPrincipal(gatewayId, account)
    const row = currentGatewayPhone(registry, deviceId, keypair.publicKeyB64, gatewayId, accountId)
    if (
      !row ||
      (connection &&
        (connection.signal.aborted ||
          (row.credentialRevision ?? 0) !== connection.device.credentialRevision))
    ) {
      throw refused()
    }
    const { grantId, phoneKey, firstSequence } = row.gatewayGrant
    const principal: GatewayCommandPrincipal = {
      id: accountId,
      actor: { accountId, deviceId, deviceLabel: gatewayPhoneLabel(row) },
      channel: 'pairedDevice',
      publishReceipt: true,
      isCurrentOwner: () =>
        isServing() &&
        currentAccount() === account &&
        !connection?.signal.aborted &&
        currentGatewayPhone(registry, deviceId, keypair.publicKeyB64, gatewayId, accountId)
          ?.gatewayGrant.grantId === grantId
    }
    return { ...principal, grantId, phoneKey, firstSequence }
  }

  private probe(gatewayId: string, authorityEpoch: number, grantId: string): GatewayProbe {
    return {
      schemaVersion: GATEWAY_SCHEMA_VERSION,
      gatewayId,
      authorityEpoch,
      grantId,
      displayName: sanitizeDeviceLabel(this.options.displayName(), 'This computer'),
      leaseExpiresAt: this.now() + GATEWAY_LEASE_MS,
      encryptionKey: this.options.keypair.publicKeyB64,
      alertSigningKey: this.signingKey
    }
  }

  private assertServing() {
    if (!this.options.isServing()) {
      throw new GatewayNetworkRefusal('gateway_unavailable', 'The gateway is unavailable.')
    }
  }
}
