import type { PairingDeviceTransport } from '../../../../shared/remote-runtime/pairing/pairing-device-admin-contract'

export type LiveDeviceTransport = PairingDeviceTransport

/** Which signed-in devices hold a socket now, and over which route (Relay wins when both are open). */
export function liveDeviceTransports(
  sockets: Iterable<{ device: { deviceId: string }; transport: { transport: string } }>
): Map<string, LiveDeviceTransport> {
  const live = new Map<string, LiveDeviceTransport>()
  for (const socket of sockets) {
    const route = socket.transport.transport === 'relay' ? 'relay' : 'direct'
    if (route === 'relay' || !live.has(socket.device.deviceId)) {
      live.set(socket.device.deviceId, route)
    }
  }
  return live
}
