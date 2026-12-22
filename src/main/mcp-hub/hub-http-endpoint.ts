// Where this process serves the hub over HTTP, for the runtime metadata the CLI reads.
let endpoint: string | null = null
const listeners = new Set<() => void>()

export function hubHttpMetadata(): { mcpHubEndpoint?: string } {
  return endpoint ? { mcpHubEndpoint: endpoint } : {}
}

export function setHubHttpEndpoint(next: string | null): void {
  endpoint = next
  for (const listener of listeners) {
    listener()
  }
}

export function onHubHttpEndpoint(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
