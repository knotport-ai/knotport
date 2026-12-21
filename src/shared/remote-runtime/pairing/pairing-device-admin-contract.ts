import { z } from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'
import type { DeviceScope } from '../session-graph/runtime-session-contracts'

export const PAIRING_LIST_DEVICES_METHOD = 'pairing.listDevices'
export const PAIRING_REVOKE_DEVICE_METHOD = 'pairing.revokeDevice'

export const PairingRevokeDeviceParamsSchema = lazyZodSchema(() =>
  z.object({ deviceId: z.string().min(1).max(256) }).strict()
)

export type PairingDeviceSummary = {
  deviceId: string
  name: string
  scope: DeviceScope
  pairedAt: number
  lastSeenAt: number | null
  /** Whether the device holds a signed-in connection now. Absent from servers that predate it. */
  connected?: boolean
  /** The route of that live connection; absent while disconnected. */
  transport?: PairingDeviceTransport
}

export type PairingDeviceTransport = 'direct' | 'relay'

export type PairingListDevicesResult = { devices: PairingDeviceSummary[] }
export type PairingRevokeDeviceResult = { status: 'revoked' | 'not_found' | 'cleanup_failed' }
