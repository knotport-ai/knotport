import { z } from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { UCP_DEFAULT_VERSION, type UcpCapability, type UcpProfile } from './ucp-resource-wire'

/** UCP capability identifier advertising Layer-4 E2EE P2P Private Mode support. */
export const UCP_P2P_PRIVATE_MODE_CAPABILITY = 'com.knotport.p2p.v1' as const

export const UcpP2pCapabilityConfigWire = lazyZodSchema(() =>
  z.object({
    endpoint_id: z.string().min(1).optional(),
    relay_hints: z.array(z.string().min(1)).optional(),
    max_relay_file_bytes: z.number().int().positive().optional()
  })
)
export type UcpP2pCapabilityConfig = z.infer<typeof UcpP2pCapabilityConfigWire>

export function buildUcpP2pCapabilityEntry(
  config?: UcpP2pCapabilityConfig,
  version: string = UCP_DEFAULT_VERSION
): UcpCapability {
  const entry: UcpCapability = { version }
  if (config && Object.keys(config).length > 0) {
    entry.config = { ...config }
  }
  return entry
}

export function withUcpP2pCapability(
  profile: UcpProfile,
  config?: UcpP2pCapabilityConfig
): UcpProfile {
  const version = profile.ucp.version || UCP_DEFAULT_VERSION
  const existingEntries = profile.ucp.capabilities[UCP_P2P_PRIVATE_MODE_CAPABILITY] ?? []
  const nextEntry = buildUcpP2pCapabilityEntry(config, version)
  const filtered = existingEntries.filter((entry) => entry.version !== version)
  return {
    ...profile,
    ucp: {
      ...profile.ucp,
      capabilities: {
        ...profile.ucp.capabilities,
        [UCP_P2P_PRIVATE_MODE_CAPABILITY]: [...filtered, nextEntry]
      }
    }
  }
}

export function supportsUcpP2pPrivateMode(profile: Pick<UcpProfile, 'ucp'>): boolean {
  const entries = profile.ucp.capabilities[UCP_P2P_PRIVATE_MODE_CAPABILITY]
  return Array.isArray(entries) && entries.length > 0
}
