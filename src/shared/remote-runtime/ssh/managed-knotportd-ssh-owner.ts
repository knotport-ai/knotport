import type { SshTarget, SshTargetOwner } from './ssh-types'

/** The runtime id phase-3 builds wrote into `owner` before the fence moved to `knotportdFence`. */
const LEGACY_MANAGED_KNOTPORTD_RUNTIME_ID_PREFIX = 'managed-knotportd:'

/** The managed Knotport server this host serves, or null for a direct SSH host. */
export function getManagedKnotportdFenceEnvironmentId(
  target: Pick<SshTarget, 'knotportdFence'> | undefined
): string | null {
  return target?.knotportdFence?.environmentId || null
}

/** Every server id a managed-host claim names: its fence and any unfinished setup. */
export function getManagedKnotportdClaimEnvironmentIds(
  target: Pick<SshTarget, 'knotportdFence' | 'knotportdProvisioning'>
): string[] {
  return [target.knotportdFence?.environmentId, target.knotportdProvisioning?.requestId].filter(
    (id): id is string => id !== undefined
  )
}

/** Reads a legacy `owner` fence, only to migrate it to `knotportdFence` on load. */
export function getLegacyManagedKnotportdOwnerEnvironmentId(
  owner: SshTargetOwner | undefined
): string | null {
  if (!owner?.runtimeId.startsWith(LEGACY_MANAGED_KNOTPORTD_RUNTIME_ID_PREFIX)) {
    return null
  }
  return owner.runtimeId.slice(LEGACY_MANAGED_KNOTPORTD_RUNTIME_ID_PREFIX.length) || null
}

export function isEphemeralRuntimeSshOwner(owner: SshTargetOwner | undefined): boolean {
  return (
    owner?.type === 'on-demand-runtime' &&
    getLegacyManagedKnotportdOwnerEnvironmentId(owner) === null
  )
}

/** Every VM a recipe makes shares its label, so the runtime id keeps their server names unique. */
export function managedKnotportdServerName(target: Pick<SshTarget, 'label' | 'owner'>): string {
  const runtimeId = isEphemeralRuntimeSshOwner(target.owner) ? target.owner?.runtimeId : undefined
  return runtimeId ? `${target.label} VM ${runtimeId.slice(-8)}` : target.label
}

/** Refusal for a new desktop automation on a host whose managed Knotport server owns its automations. */
export function moveProjectToManagedHostFirst(host: string): string {
  return `Move this project to ${host} first.`
}
