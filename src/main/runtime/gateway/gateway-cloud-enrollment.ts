import { randomUUID } from 'node:crypto'
import { runKeyedSerializedOperation } from '../../../shared/concurrency/keyed-serialized-operations'
import {
  GATEWAY_CLOUD_ROUTE_ROLE,
  GATEWAY_ENROLLMENT_LIFETIME_MS,
  type GatewayCloudChallenge,
  type GatewayCloudDescriptor
} from '../../../shared/gateway/gateway-cloud-v1'
import { type GatewayAccountClient, GatewayAccountError } from './gateway-account-client'
import type { E2EEKeypair } from '../rpc/server/pairing/e2ee-keypair'
import type { GatewayCloudState, GatewayCloudStateStore } from './gateway-cloud-store'
import {
  openGatewayEnrollment,
  sealGatewayEnrollment,
  signGatewayChallenge,
  verifyGatewayChallenge
} from './gateway-cloud-crypto'

type Options = {
  store: GatewayCloudStateStore
  descriptor: () => Promise<GatewayCloudDescriptor>
  key: E2EEKeypair
  ownerCall: <T>(
    call: (client: GatewayAccountClient, accountId: string) => Promise<T>
  ) => Promise<T>
  now: () => number
  changed: () => void
}

export class GatewayCloudEnrollment {
  private challenge: GatewayCloudChallenge | undefined
  private current: GatewayCloudState | null = null
  private readonly jobs = new Map<string, Promise<void>>()
  private opening: Promise<void> | undefined

  constructor(private readonly options: Options) {}

  get state(): GatewayCloudState | null {
    return this.current
  }

  ready(): Promise<void> {
    this.opening ??= this.options.store.read().then((saved) => {
      this.current = saved
    })
    return this.opening
  }

  private locked<T>(work: () => Promise<T>): Promise<T> {
    return runKeyedSerializedOperation(this.jobs, 'enrollment', async () => {
      await this.ready()
      return work()
    })
  }

  private async save(state: GatewayCloudState): Promise<void> {
    await this.options.store.write(state)
    this.current = state
    this.options.changed()
  }

  newChallenge(): Promise<GatewayCloudChallenge> {
    return this.locked(async () => {
      const descriptor = await this.options.descriptor()
      if (this.current) {
        throw new Error('This gateway already has an enrollment.')
      }
      return (this.challenge = signGatewayChallenge(
        {
          descriptor,
          nonce: randomUUID(),
          expiresAt: this.options.now() + GATEWAY_ENROLLMENT_LIFETIME_MS
        },
        this.options.key
      ))
    })
  }

  registerMac(): Promise<GatewayCloudDescriptor> {
    return this.locked(async () => {
      const descriptor = await this.options.descriptor()
      return this.options.ownerCall(async (client, accountId) => {
        if (this.current) {
          if (
            this.current.role === 'mac' &&
            !this.current.revoked &&
            this.current.accountId === accountId &&
            this.current.gatewayId === descriptor.gatewayId
          ) {
            return descriptor
          }
          throw new Error('This gateway already has an enrollment.')
        }
        const credential = await this.register(client, descriptor)
        await this.save({ ...credential, accountId, role: 'mac', pin: null })
        return descriptor
      })
    })
  }

  approveCloud(
    challenge: GatewayCloudChallenge
  ): Promise<{ schemaVersion: 1; gatewayId: string; ciphertext: string }> {
    return this.locked(async () => {
      const owner = await this.options.descriptor()
      const { now } = this.options
      const local = this.current
      const target = challenge.descriptor
      if (
        !local ||
        local.revoked ||
        local.role !== 'mac' ||
        local.pin ||
        local.gatewayId !== owner.gatewayId ||
        target.gatewayId === owner.gatewayId ||
        target.alertSigningKey === owner.alertSigningKey ||
        target.encryptionKey === owner.encryptionKey ||
        !verifyGatewayChallenge(challenge) ||
        challenge.expiresAt <= now() ||
        challenge.expiresAt > now() + GATEWAY_ENROLLMENT_LIFETIME_MS
      ) {
        throw new Error('The cloud gateway challenge cannot be approved.')
      }
      return this.options.ownerCall(async (client, accountId) => {
        if (local.accountId !== accountId || challenge.expiresAt <= now()) {
          throw new Error('The gateway approval is no longer current.')
        }
        const { credential } = await this.register(client, target)
        const linkId = randomUUID()
        if (challenge.expiresAt <= now()) {
          throw new Error('The gateway approval expired before registration completed.')
        }
        const ciphertext = sealGatewayEnrollment(
          {
            schemaVersion: 1,
            accountId,
            gateway: target,
            owner,
            credential,
            linkId,
            nonce: challenge.nonce,
            expiresAt: challenge.expiresAt
          },
          this.options.key
        )
        await this.save({
          ...local,
          pin: { linkId, peer: target, role: GATEWAY_CLOUD_ROUTE_ROLE }
        })
        return { schemaVersion: 1, gatewayId: target.gatewayId, ciphertext }
      })
    })
  }

  activateCloud(
    gatewayId: string,
    ciphertext: string,
    pinnedOwnerKey: string
  ): Promise<{ gatewayId: string; accountId: string }> {
    return this.locked(async () => {
      const challenge = this.challenge
      const body = openGatewayEnrollment(ciphertext, this.options.key, pinnedOwnerKey)
      const target = challenge?.descriptor
      if (
        this.current ||
        !challenge ||
        !target ||
        !body ||
        body.owner.alertSigningKey !== pinnedOwnerKey ||
        gatewayId !== target.gatewayId ||
        body.gateway.gatewayId !== target.gatewayId ||
        body.gateway.encryptionKey !== target.encryptionKey ||
        body.gateway.alertSigningKey !== target.alertSigningKey ||
        body.gateway.displayLabel !== target.displayLabel ||
        body.nonce !== challenge.nonce ||
        body.expiresAt !== challenge.expiresAt ||
        body.expiresAt <= this.options.now()
      ) {
        throw new Error('The cloud gateway enrollment is invalid or expired.')
      }
      await this.save({
        gatewayId,
        accountId: body.accountId,
        credential: body.credential,
        role: 'cloud',
        pin: { linkId: body.linkId, peer: body.owner, role: GATEWAY_CLOUD_ROUTE_ROLE }
      })
      this.challenge = undefined
      return { gatewayId, accountId: body.accountId }
    })
  }

  disablePeer(
    revoke: boolean,
    beforeUnpin?: (state: GatewayCloudState) => Promise<void>
  ): Promise<void> {
    return this.locked(async () => {
      const state = this.current
      if (!state?.pin) {
        return
      }
      if (revoke && state.role === 'mac') {
        await this.options.ownerCall(async (client, account) => {
          if (state.accountId !== account) {
            throw new Error('The gateway approval is no longer current.')
          }
          await client.revoke(state.pin!.peer.gatewayId)
        })
        await this.save({ ...state, pin: null })
        return
      }
      if (!revoke) {
        await beforeUnpin?.(state)
      }
      await this.save({ ...state, pin: null })
    })
  }

  acceptPeerRevocation(expected: GatewayCloudState): Promise<void> {
    return this.locked(async () => {
      if (this.current === expected) {
        await this.save({ ...expected, pin: null })
      }
    })
  }

  deauthorize(expected: GatewayCloudState): Promise<void> {
    return this.locked(async () => {
      if (this.current === expected) {
        this.current = { ...expected, revoked: true, pin: null }
        await this.save(this.current)
      }
    })
  }

  private async register(client: GatewayAccountClient, descriptor: GatewayCloudDescriptor) {
    const result = await client
      .enroll({
        gatewayId: descriptor.gatewayId,
        publicKey: descriptor.alertSigningKey,
        displayLabel: descriptor.displayLabel
      })
      .catch(async (error: unknown) => {
        if (!(error instanceof GatewayAccountError) || error.status !== 409) {
          throw error
        }
        const existing = (await client.directory()).find(
          ({ gatewayId }) => gatewayId === descriptor.gatewayId
        )
        if (existing?.publicKey !== descriptor.alertSigningKey) {
          throw error
        }
        return client.rotate(descriptor.gatewayId)
      })
    if (result.gatewayId !== descriptor.gatewayId) {
      throw new Error('The account service enrolled a different gateway.')
    }
    return result
  }
}
