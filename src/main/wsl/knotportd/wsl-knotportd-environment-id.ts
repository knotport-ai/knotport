import { wslDistroHolderKey } from '../discovery/wsl-distro-holder-record'
import type { WslKnotportdHostTarget } from './wsl-knotportd-host-target'

const WSL_KNOTPORTD_ENVIRONMENT_ID_PREFIX = 'wsl:'

/** Every registered WSL host's environment id. */
export function defaultWslKnotportdEnvironmentId(distro: string): string {
  return `${WSL_KNOTPORTD_ENVIRONMENT_ID_PREFIX}${wslDistroHolderKey(distro)}`
}

/** Synchronous, for callers that only hold an environment id. */
export function isWslKnotportdEnvironmentId(environmentId: string): boolean {
  return environmentId.startsWith(WSL_KNOTPORTD_ENVIRONMENT_ID_PREFIX)
}

/** The deploy target for a distro; an explicit environment id or label wins. */
export function wslKnotportdHostTarget(
  distro: string,
  options: { environmentId?: string; label?: string }
): WslKnotportdHostTarget {
  return {
    kind: 'wsl',
    id: options.environmentId ?? defaultWslKnotportdEnvironmentId(distro),
    distro,
    label: options.label ?? distro
  }
}
