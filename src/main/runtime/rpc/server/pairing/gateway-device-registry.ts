import type { DeviceEntry } from './device-entry'
import { DeviceRegistrySightings } from './device-registry-sightings'

export class GatewayDeviceRegistry extends DeviceRegistrySightings {
  setGatewayGrant(deviceId: string, grant: DeviceEntry['gatewayGrant']): boolean {
    this.adoptExternalEdits({ fresh: true })
    const row = this.getDevice(deviceId)
    if (
      !row ||
      (grant &&
        (row.devicePublicKeyB64 !== grant.phoneKey ||
          (row.credentialRevision ?? 0) !== grant.credentialRevision))
    ) {
      return false
    }
    this.save(
      this.devices.map((device) =>
        device.deviceId === deviceId ? { ...device, gatewayGrant: grant } : device
      ),
      { durable: true }
    )
    return (
      this.getDevice(deviceId)?.gatewayGrant?.grantId === grant?.grantId &&
      this.getDevice(deviceId) !== null
    )
  }
}
