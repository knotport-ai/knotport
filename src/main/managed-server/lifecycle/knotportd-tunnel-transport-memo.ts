export type KnotportdTunnelTransport = 'tcp_forward' | 'stdio_bridge'

const transports = new Map<string, KnotportdTunnelTransport>()

export function rememberKnotportdTunnelTransport(
  targetId: string,
  transport: KnotportdTunnelTransport
): void {
  transports.set(targetId, transport)
}

export function knownKnotportdTunnelTransport(targetId: string): KnotportdTunnelTransport | null {
  return transports.get(targetId) ?? null
}
