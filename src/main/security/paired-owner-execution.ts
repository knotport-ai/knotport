import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { getProfileUserDataPath } from '../knotport-profiles/profile-storage-paths'
import type { DeviceEntry } from '../runtime/rpc/server/pairing/device-entry'
import { ordinaryOwnerBuild } from './ordinary-owner-execution'
import { getDesktopOwnerCommandSigner } from './owner-command-signer'

export type PairedOwnerExecutionProof = {
  deviceId: string
  credentialRevision: number
  grantId: string
}

export type PairedOwnerExecutionGrant = {
  grantId: string
  credentialRevision: number
  accountId: string
  signature: string
}

const hosts = new Map<
  string,
  {
    account: () => string | null
    device: (id: string) => DeviceEntry | null
  }
>()

/** This host's registry and authenticated account, never a remote device's display claim. */
export function registerPairedOwnerExecutionHost(
  directory: string,
  account: () => string | null,
  device: (id: string) => DeviceEntry | null
): void {
  hosts.set(resolve(directory), { account, device })
}

function localHost() {
  return hosts.get(resolve(getProfileUserDataPath()))
}

function fact(device: DeviceEntry, grant: Omit<PairedOwnerExecutionGrant, 'signature'>): string {
  return JSON.stringify([
    'paired-owner-execution/v1',
    device.deviceId,
    device.devicePublicKeyB64,
    grant.credentialRevision,
    grant.accountId,
    grant.grantId
  ])
}

function eligibleKey(device: DeviceEntry): boolean {
  return (
    device.credentialKind === 'device-key' &&
    Boolean(device.devicePublicKeyB64) &&
    device.lastSeenAt > 0 &&
    !device.ephemeral &&
    !device.delegatedBrowser &&
    !device.parentDeviceId &&
    !device.createdByDeviceId
  )
}

export function canApprovePairedOwnerExecution(device: DeviceEntry): boolean {
  return ordinaryOwnerBuild() && eligibleKey(device) && Boolean(localHost()?.account())
}

/** Called only from the local owner window's Settings action. */
export function approvePairedOwnerExecution(
  device: DeviceEntry
): PairedOwnerExecutionGrant | undefined {
  const accountId = localHost()?.account()
  if (!accountId || !canApprovePairedOwnerExecution(device)) {
    return undefined
  }
  const grant = {
    grantId: randomUUID(),
    credentialRevision: device.credentialRevision ?? 0,
    accountId
  }
  const signature = getDesktopOwnerCommandSigner().signLocalOwnerQueueFact(fact(device, grant))
  return signature ? { ...grant, signature } : undefined
}

export function currentPairedOwnerExecution(proof: PairedOwnerExecutionProof): boolean {
  if (!ordinaryOwnerBuild()) {
    return false
  }
  const host = localHost()
  const device = host?.device(proof.deviceId)
  const grant = device?.ownerBotExecution
  return Boolean(
    device &&
    grant &&
    eligibleKey(device) &&
    (device.credentialRevision ?? 0) === proof.credentialRevision &&
    grant.credentialRevision === proof.credentialRevision &&
    grant.grantId === proof.grantId &&
    grant.accountId === host?.account() &&
    getDesktopOwnerCommandSigner().verifyLocalOwnerQueueFact(fact(device, grant), grant.signature)
  )
}

export function pairedOwnerExecutionProof(
  device: DeviceEntry,
  revision: number
): PairedOwnerExecutionProof | undefined {
  const grant = device.ownerBotExecution
  if (!grant) {
    return undefined
  }
  const proof = { deviceId: device.deviceId, credentialRevision: revision, grantId: grant.grantId }
  return currentPairedOwnerExecution(proof) ? proof : undefined
}
