import { approvePairedOwnerExecution } from '../../../../security/paired-owner-execution'
// Per-device revocable tokens isolate compromises; persist with hardened metadata-style permissions.
import type { DeviceScope } from '../../../../../shared/remote-runtime/session-graph/runtime-session-contracts'
import { mintTokenDevice } from './device-credential'
import { planDeviceKeyFork } from './device-key-fork'
import * as Tickets from './pairing-ticket-exchange'
import { planIdleEphemeralPrune } from './ephemeral-device-rows'
import { GatewayDeviceRegistry } from './gateway-device-registry'
import type { RelayDeviceBinding } from '../../../mobile-cloud-relay/pairing/relay-revoke-outbox'
import type { MobilePairingConnectionMode } from '../../../../../shared/remote-runtime/pairing/mobile-pairing-connection-mode'
import {
  connectionModeForRoutePolicy,
  routePolicyFromConnectionMode,
  type PhoneRoutePolicy
} from '../../../../../shared/remote-runtime/pairing/phone-route-policy'
import type { RuntimePairingReach } from '../../../../../shared/remote-runtime/pairing/runtime-pairing-reach'
import type { DelegatedPhone } from '../../../../../shared/remote-runtime/pairing/delegated-mobile-device-contract'
import * as Delegation from './delegated-mobile-devices'
import type { RuntimeDeviceGrant } from '../../callers/rpc-method-permission'
import { validGrants } from './device-registry-row-validation'
import * as Offers from './pairing-offer-expiry'
import { sameKnotportAccount } from './paired-device-typist'
import * as Device from './device-entry'
import type { MobilePushRegistration } from '../../../../../shared/notifications/mobile-push-contract'

export class DeviceRegistry extends GatewayDeviceRegistry {
  addDevice(
    name: string,
    scope: DeviceScope = 'mobile',
    pairingReach: RuntimePairingReach = 'network',
    grants: readonly RuntimeDeviceGrant[] = [],
    options: Device.PendingOfferOptions = {}
  ): Device.TokenDeviceEntry {
    return this.createAndPersistDevice(this.devices, name, scope, pairingReach, grants, options)
  }

  private createAndPersistDevice(
    existingDevices: Device.DeviceEntry[],
    name: string,
    scope: DeviceScope,
    pairingReach: RuntimePairingReach,
    grants: readonly RuntimeDeviceGrant[],
    options: Device.PendingOfferOptions
  ): Device.TokenDeviceEntry {
    const entry = mintTokenDevice(name, scope, pairingReach, grants, options)
    const nextDevices = [...existingDevices, entry]
    // Credentials become valid only after durable persistence.
    this.devices = this.save(nextDevices)
    this.sessionTokens.set(entry.deviceId, entry.token)
    return { ...(this.getDevice(entry.deviceId) ?? entry), token: entry.token }
  }

  /** Coalesce re-advertisement onto one unused token so repeated QR requests cannot orphan credentials. */
  getOrCreatePendingDevice(
    name: string,
    scope: DeviceScope = 'mobile',
    pairingReach: RuntimePairingReach = 'network',
    grants: readonly RuntimeDeviceGrant[] = [],
    options: Device.PendingOfferOptions = {}
  ): Device.TokenDeviceEntry {
    // Never show a QR for an offer an admin removed on disk.
    this.adoptExternalEdits({ fresh: true })
    // Relay-bound rows leave through the caller's discard, which queues the cloud revoke first.
    const live = Offers.withoutExpiredUnboundOffers(this.devices, this.seenDeviceIds)
    if (live !== this.devices) {
      this.saveOrLog({}, 'prune expired pairing offers', this.devices, live)
    }
    // Reuse only identical grants so re-advertisement cannot expand permissions.
    const existing = this.getPendingDevice(
      scope,
      options.offerTtlMs,
      grants,
      options.createdByDeviceId
    )
    if (existing) {
      // Widen advertised reach, never narrow it and break an off-host link already handed out.
      const widen = pairingReach === 'network' && existing.pairingReach !== 'network'
      // Removed on disk meanwhile: mint a fresh offer rather than hand out a revoked one.
      const offered = widen ? this.setPairingReach(existing, 'network') : existing
      return offered ?? this.addDevice(name, scope, pairingReach, grants, options)
    }
    const retained = Offers.withoutStaleUnreusableUnboundOffers(
      this.devices,
      scope,
      this.seenDeviceIds,
      validGrants(grants, scope) ?? [],
      options.offerTtlMs,
      options.createdByDeviceId,
      (device) => this.sessionTokens.has(device.deviceId) || device.token !== undefined
    )
    return this.createAndPersistDevice(retained, name, scope, pairingReach, grants, options)
  }

  private setPairingReach(
    existing: Device.TokenDeviceEntry,
    pairingReach: RuntimePairingReach
  ): Device.TokenDeviceEntry | null {
    const updated: Device.TokenDeviceEntry = { ...existing, pairingReach }
    return this.replaceRow(existing.deviceId, () => updated) ? updated : null
  }

  /** Explicit QR regeneration revokes leaked unused offers; ordinary re-advertisement reuses them. */
  rotatePendingDevice(
    name: string,
    scope: DeviceScope = 'mobile',
    pairingReach: RuntimePairingReach = 'network',
    grants: readonly RuntimeDeviceGrant[] = [],
    options: Device.PendingOfferOptions = {}
  ): Device.TokenDeviceEntry {
    // Authentication marks seen before child sync, so pending runtime offers cannot have children.
    const pending = new Set<Device.DeviceEntry>(
      this.listPendingDevices(scope, options.createdByDeviceId)
    )
    this.dropSessionTokens([...pending].map((d) => d.deviceId))
    const retained = this.devices.filter((d) => !pending.has(d))
    return this.createAndPersistDevice(retained, name, scope, pairingReach, grants, options)
  }

  /** Create-or-return one mobile child per phoneKey under `parent`, in `phones` order. */
  upsertDelegatedMobileDevices(
    parent: Device.DeviceEntry,
    phones: readonly DelegatedPhone[],
    origin?: string
  ): Delegation.DelegatedMobileDeviceEntry[] {
    // Plan over the file as it is: an unchanged child removed on disk would skip the save's merge.
    this.adoptExternalEdits({ fresh: true })
    const plan = Delegation.planDelegatedMobileDevices(
      this.devices,
      parent,
      phones,
      origin,
      Date.now(),
      this.sessionTokens
    )
    if (plan.nextDevices !== this.devices) {
      this.devices = this.save(plan.nextDevices)
    }
    // A child the file had already lost is dropped by the save: never hand out its token.
    return plan.entries.filter((entry) => {
      const kept = this.getDevice(entry.deviceId) !== null
      if (kept) {
        this.sessionTokens.set(entry.deviceId, entry.token)
      } else {
        this.sessionTokens.delete(entry.deviceId)
      }
      return kept
    })
  }

  removeDevice(deviceId: string): boolean {
    return this.removeDevices(new Set([deviceId]))
  }

  removeDevices(deviceIds: ReadonlySet<string>): boolean {
    this.dropSessionTokens(deviceIds)
    const nextDevices = this.devices.filter((device) => !deviceIds.has(device.deviceId))
    if (nextDevices.length === this.devices.length) {
      return false
    }
    this.devices = this.save(nextDevices)
    return true
  }

  /** The offer re-advertisement under `offerTtlMs` would reuse (only when its token is still in memory). */
  getPendingDevice(
    scope: DeviceScope = 'mobile',
    offerTtlMs?: number,
    grants: readonly RuntimeDeviceGrant[] = [],
    createdByDeviceId?: string
  ): Device.TokenDeviceEntry | null {
    this.adoptExternalEdits({ fresh: true })
    return Offers.reusablePairingOffer(
      this.pendingOffersWithSessionTokens(this.listPendingDevices(scope)),
      validGrants(grants, scope) ?? [],
      offerTtlMs,
      createdByDeviceId
    )
  }

  setRelayBinding(deviceId: string, binding: RelayDeviceBinding | undefined): boolean {
    if (binding === undefined) {
      return this.replaceRow(deviceId, ({ relayBinding: _dropped, ...rest }) => rest)
    }
    return (
      binding.relayDeviceId === deviceId &&
      this.replaceRow(deviceId, (device) => ({ ...device, relayBinding: binding }))
    )
  }

  setPushRegistration(deviceId: string, registration: MobilePushRegistration | null): boolean {
    return (
      this.getDevice(deviceId)?.scope === 'mobile' &&
      this.replaceRow(deviceId, (device) => Device.withPushRegistration(device, registration))
    )
  }

  /** A paired desktop's claimed Knotport account; null forgets it (signed out). */
  setKnotportAccount(deviceId: string, account: Device.DeviceKnotportAccount | null): boolean {
    const current = this.getDevice(deviceId)
    if (current?.scope !== 'runtime') {
      return false
    }
    if (sameKnotportAccount(current.knotportAccount, account)) {
      return true
    }
    return this.replaceRow(deviceId, (device) => {
      const { knotportAccount: _dropped, ...rest } = device
      return account ? { ...rest, knotportAccount: account } : rest
    })
  }

  setOriginClientInstance(deviceId: string, originClientInstanceId: string): boolean {
    return this.replaceRow(deviceId, (device) => ({ ...device, originClientInstanceId }))
  }

  setMobilePairingConnectionMode(deviceId: string, mode: MobilePairingConnectionMode): boolean {
    return (
      this.getDevice(deviceId)?.scope === 'mobile' &&
      this.replaceRow(deviceId, (device) => ({
        ...device,
        mobilePairingConnectionMode: mode,
        routePolicy: routePolicyFromConnectionMode(mode)
      }))
    )
  }

  getMobilePairingConnectionMode(deviceId: string): MobilePairingConnectionMode | null {
    return Device.mobilePairingConnectionModeOf(this.getDevice(deviceId))
  }

  setPhoneRoutePolicy(deviceId: string, routePolicy: PhoneRoutePolicy): boolean {
    return (
      this.getDevice(deviceId)?.scope === 'mobile' &&
      this.replaceRow(deviceId, (device) => ({
        ...device,
        routePolicy,
        mobilePairingConnectionMode: connectionModeForRoutePolicy(routePolicy)
      }))
    )
  }

  getPhoneRoutePolicy(deviceId: string): PhoneRoutePolicy | null {
    return Device.phoneRoutePolicyOf(this.getDevice(deviceId))
  }

  listDevices(options: { fresh?: boolean } = {}): readonly Device.DeviceEntry[] {
    if (options.fresh) {
      this.adoptExternalEdits({ fresh: true })
    }
    return this.devices
  }

  validateToken(token: string): Device.DeviceEntry | null {
    this.adoptExternalEdits()
    const device = Device.findTokenDevice(this.devices, token, this.seenDeviceIds)
    return device && Tickets.isExchangeSignIn(device, token)
      ? this.retirePairingToken(device)
      : device
  }

  /** Durable before the reply, so a client that stores the replacement can always sign in with it. */
  exchangePairingTicket(deviceId: string, presentedToken: string, exchangeToken: string): void {
    this.adoptExternalEdits()
    const next = Tickets.planTicketExchange(this.devices, deviceId, presentedToken, exchangeToken)
    this.devices = this.save(next, { durable: true })
  }

  /** After an authenticated key sign-in; a failed write is retried on the next one. */
  retireForkedTicket(signedInDeviceId: string): void {
    const next = Tickets.planForkedTicketRetirement(this.devices, signedInDeviceId)
    if (next) {
      this.saveOrLog(
        { durable: true },
        'retire a pairing code a browser replaced',
        this.devices,
        next
      )
    }
  }

  /** First sign-in with the replacement; a failed write keeps both tokens and retries next sign-in. */
  private retirePairingToken(device: Device.DeviceEntry): Device.DeviceEntry {
    const promoted = Tickets.promoteExchangedTicket(device)
    try {
      this.devices = this.save(
        this.devices.map((d) => (d === device ? promoted : d)),
        { durable: true }
      )
      return this.getDevice(device.deviceId) ?? promoted
    } catch (error) {
      console.error('[runtime] Failed to retire an exchanged pairing token:', error)
      return {
        ...device,
        tokenHash: promoted.tokenHash,
        callerFingerprint: promoted.callerFingerprint
      }
    }
  }

  // Clients erase keys on unknown; reserve that verdict for readable absence.
  lookupDeviceKey(deviceId: string): Device.DeviceKeyLookup {
    this.adoptExternalEdits()
    const lookup = Device.lookupDeviceKeyRow(this.getDevice(deviceId), this.devices)
    return lookup.kind === 'unknown' && (this.registryUnreadable || this.registryDoubtful)
      ? { kind: 'unavailable' }
      : lookup
  }

  forkDeviceKey(
    legacyDeviceId: string,
    devicePublicKeyB64: string,
    label: string,
    options: { ephemeral?: boolean } = {}
  ): Device.DeviceEntry {
    const fork = planDeviceKeyFork(
      this.devices,
      legacyDeviceId,
      devicePublicKeyB64,
      label,
      Date.now(),
      options
    )
    if (fork.created) {
      // Remembered so the link is never reported as an outdated client once session keys are gone.
      const next = options.ephemeral
        ? fork.nextDevices.map((device) =>
            device.deviceId === legacyDeviceId && device.servesSessionBrowsers !== true
              ? { ...device, servesSessionBrowsers: true as const }
              : device
          )
        : fork.nextDevices
      this.devices = this.save(next, { durable: true })
    }
    return fork.entry
  }

  /** Removal revokes credentials, so pruning must persist durably. */
  pruneIdleEphemeralDevices(now: number, isLive: (deviceId: string) => boolean): string[] {
    const plan = planIdleEphemeralPrune(this.devices, now, isLive)
    if (plan.removed.length > 0) {
      this.devices = this.save(plan.nextDevices, { durable: true })
    }
    return plan.removed
  }

  setOwnerBotExecution(deviceId: string, enabled: boolean): boolean {
    this.adoptExternalEdits()
    const row = this.devices.find((device) => device.deviceId === deviceId)
    if (!row) {
      return false
    }
    const approval = enabled ? approvePairedOwnerExecution(row) : undefined
    if (enabled && !approval) {
      return false
    }
    this.devices = this.save(
      this.devices.map((device) =>
        device.deviceId === deviceId ? { ...device, ownerBotExecution: approval } : device
      ),
      { durable: true }
    )
    return this.getDevice(deviceId)?.ownerBotExecution?.grantId === approval?.grantId
  }

  resolveAuthenticatedPrincipal(
    principal: Device.AuthenticatedPrincipalBinding
  ): Device.DeviceEntry | null {
    this.adoptExternalEdits()
    return Device.findPrincipalDevice(this.devices, principal)
  }
}
