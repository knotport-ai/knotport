import type { HostResourceHealth } from '../diagnostics/resource-health'

export type ResourceCleanupKind = 'caches' | 'temporary'

export type ResourceCleanupEstimate = {
  count: number
  bytes: number
  /** Digest of the exact eligible set. No renderer-supplied paths are accepted. */
  revision: string
}

export type ResourceCleanupSnapshot = {
  health?: HostResourceHealth
  caches: ResourceCleanupEstimate
  temporary: ResourceCleanupEstimate
  changed?: boolean
}

export type ResourceCleanupRequest = {
  kind: ResourceCleanupKind
  revision: string
}
