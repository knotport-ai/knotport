/** Preserve older hosts' watermark for profile and RPC round trips. Date IDs are always explicit. */
export type RetiredNameRegistry = {
  exhaustedTiers: number
  names: readonly string[]
}

export const EMPTY_RETIRED_NAME_REGISTRY: RetiredNameRegistry = { exhaustedTiers: 0, names: [] }

export function clampExhaustedTiers(value: unknown): number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0
    ? Math.min(value, 999_999)
    : 0
}

export function createRetiredNameLookup(registry: RetiredNameRegistry): (name: string) => boolean {
  const explicit = new Set(registry.names.map((name) => name.trim().toLowerCase()))
  return (name) => explicit.has(name.trim().toLowerCase())
}

/** Callers validate retirement eligibility. Keep every spent path, even across years. */
export function addRetiredNames(
  registry: RetiredNameRegistry,
  incoming: Iterable<string>
): RetiredNameRegistry | null {
  const names = new Set(registry.names)
  const before = names.size
  for (const name of incoming) {
    names.add(name)
  }
  return names.size === before ? null : { ...registry, names: [...names] }
}

export function mergeRetiredNameRegistries(
  base: RetiredNameRegistry,
  incoming: RetiredNameRegistry
): RetiredNameRegistry {
  return {
    exhaustedTiers: Math.max(base.exhaustedTiers, incoming.exhaustedTiers),
    names: [...new Set([...base.names, ...incoming.names])]
  }
}

export function isEmptyRetiredNameRegistry(registry: RetiredNameRegistry): boolean {
  return registry.exhaustedTiers === 0 && registry.names.length === 0
}
