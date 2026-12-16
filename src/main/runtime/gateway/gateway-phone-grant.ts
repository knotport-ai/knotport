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
