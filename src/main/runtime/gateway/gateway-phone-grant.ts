import type { PairedAttachmentGrantCheck } from '../../../shared/rpc-contract/bot-attachment-download'
import type { E2EEAuthenticatedDevice } from '../rpc/server/mobile-e2ee-authenticated-device'
import type { GatewayNetworkHostOptions } from './gateway-network-host-options'
import { randomUUID } from 'node:crypto'
import {
  isDevicePublicKeyB64,
  sanitizeDeviceLabel
} from '../../../shared/remote-runtime/pairing/device-key-proof'
import { GATEWAY_SCHEMA_VERSION, type GatewayCursor } from '../../../shared/gateway/gateway-v1'
import type { GatewayGrant } from '../../../shared/gateway/gateway-network-v1'
import type { DeviceEntry } from '../rpc/server/pairing/device-entry'
import type { DeviceRegistry } from '../rpc/server/pairing/device-registry'

export type GatewayPhoneRegistry = Pick<
  DeviceRegistry,
  'lookupDeviceKey' | 'listDevices' | 'setGatewayGrant'
>

export function gatewayOwnerPrincipal(gatewayId: string, account: string | null): string {
  return account ?? `local-owner:${gatewayId}`
}

function ownerPhone(row: DeviceEntry): boolean {
  return (
    row.scope === 'mobile' &&
    row.lastSeenAt > 0 &&
    row.parentDeviceId === undefined &&
    row.createdByDeviceId === undefined &&
    !row.ephemeral &&
    !row.delegatedBrowser &&
    row.credentialKind === 'device-key' &&
    isDevicePublicKeyB64(row.devicePublicKeyB64)
  )
}

export function currentGatewayPhone(
  registry: GatewayPhoneRegistry,
  deviceId: string,
  gatewayKey: string,
  gatewayId: string,
  ownerPrincipal: string
): (DeviceEntry & { gatewayGrant: GatewayGrant }) | undefined {
  const lookup = registry.lookupDeviceKey(deviceId)
  if (lookup.kind !== 'found') {
    return undefined
  }
  return grantedGatewayPhone(lookup.device, gatewayKey, gatewayId, ownerPrincipal)
}

export function grantedGatewayPhone(
  row: DeviceEntry,
  gatewayKey: string,
  gatewayId: string,
  ownerPrincipal: string
): (DeviceEntry & { gatewayGrant: GatewayGrant }) | undefined {
  const grant = row.gatewayGrant
  return grant !== undefined &&
    ownerPhone(row) &&
    grant.phoneKey === row.devicePublicKeyB64 &&
    grant.credentialRevision === (row.credentialRevision ?? 0) &&
    grant.gatewayId === gatewayId &&
    grant.gatewayKey === gatewayKey &&
    grant.ownerPrincipal === ownerPrincipal
    ? { ...row, gatewayGrant: grant }
    : undefined
}

export function issueGatewayPhoneGrant(
  registry: GatewayPhoneRegistry,
  deviceId: string,
  gatewayKey: string,
  cursor: GatewayCursor,
  ownerPrincipal: string,
  now: number
): GatewayGrant | undefined {
  const gatewayId = cursor.sourceGatewayId
  const current = currentGatewayPhone(registry, deviceId, gatewayKey, gatewayId, ownerPrincipal)
  if (current) {
    return current.gatewayGrant
  }
  const lookup = registry.lookupDeviceKey(deviceId)
  if (lookup.kind !== 'found' || !ownerPhone(lookup.device)) {
    return undefined
  }
  const grant: GatewayGrant = {
    schemaVersion: GATEWAY_SCHEMA_VERSION,
    policy: 'owner-phone-v1',
    grantId: randomUUID(),
    gatewayId,
    gatewayKey,
    phoneKey: lookup.device.devicePublicKeyB64,
    ownerPrincipal,
    credentialRevision: lookup.device.credentialRevision ?? 0,
    firstSequence: cursor.sequence,
    grantedAt: now
  }
  return registry.setGatewayGrant(deviceId, grant) ? grant : undefined
}

export function gatewayPhoneLabel(row: DeviceEntry): string {
  return sanitizeDeviceLabel(row.name, 'Paired phone')
}

export function pairedAttachmentGrant(
  {
    registry,
    keypair,
    currentAccount,
    isServing
  }: Pick<GatewayNetworkHostOptions, 'registry' | 'keypair' | 'currentAccount' | 'isServing'>,
  device: E2EEAuthenticatedDevice,
  gatewayId: string
): PairedAttachmentGrantCheck {
  const account = currentAccount()
  const owner = gatewayOwnerPrincipal(gatewayId, account)
  const current = () => {
    const lookup = registry.lookupDeviceKey(device.deviceId)
    if (
      lookup.kind === 'unknown' ||
      lookup.kind === 'refused' ||
      (lookup.kind === 'found' &&
        (lookup.device.credentialRevision ?? 0) !== device.credentialRevision)
    ) {
      return 'revoked'
    }
    if (
      lookup.kind !== 'found' ||
      !isServing() ||
      currentAccount() !== account ||
      !grantedGatewayPhone(lookup.device, keypair.publicKeyB64, gatewayId, owner)
    ) {
      return 'forbidden'
    }
    return lookup.device.gatewayGrant?.grantId ?? 'forbidden'
  }
  const grant = current()
  return () => {
    const active = current()
    if (active === 'revoked' || grant === 'revoked') {
      return 'revoked'
    }
    if (grant === 'forbidden') {
      return 'forbidden'
    }
    return active === grant ? undefined : 'revoked'
  }
}
