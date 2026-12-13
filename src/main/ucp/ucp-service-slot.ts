// Host-process slot for `UcpService` so RPC methods resolve it lazily without startup coupling.
import type { UcpService } from './ucp-service'

export type UcpServiceSource = UcpService | (() => Promise<UcpService>)

let installedSource: UcpServiceSource | null = null
let resolvedInstance: UcpService | null = null
let loadingPromise: Promise<UcpService | null> | null = null
let generation = 0

export function installUcpService(source: UcpServiceSource | null): void {
  generation += 1
  resolvedInstance?.dispose()
  resolvedInstance = typeof source === 'function' ? null : source
  installedSource = source
  loadingPromise = null
}

export function getUcpService(): UcpService | null {
  return resolvedInstance
}

export function resolveUcpService(): Promise<UcpService | null> {
  if (resolvedInstance) {
    return Promise.resolve(resolvedInstance)
  }
  const source = installedSource
  if (!source) {
    return Promise.resolve(null)
  }
  if (typeof source !== 'function') {
    resolvedInstance = source
    return Promise.resolve(source)
  }
  if (!loadingPromise) {
    const loadGeneration = generation
    const loading = source()
      .then((instance) => {
        if (generation !== loadGeneration) {
          instance.dispose()
          return resolvedInstance
        }
        resolvedInstance = instance
        return instance
      })
      .catch((error) => {
        if (loadingPromise === loading) {
          loadingPromise = null
        }
        throw error
      })
    loadingPromise = loading
  }
  return loadingPromise
}
