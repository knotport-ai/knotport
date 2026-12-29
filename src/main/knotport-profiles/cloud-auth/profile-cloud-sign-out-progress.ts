// Whether the host's account is being signed out. Its session is still good meanwhile: it is revoked only
// once the clean-up that needs it is done.
let isUnderWay = false

export function startKnotportCloudSignOut(): void {
  isUnderWay = true
}

export function endKnotportCloudSignOut(): void {
  isUnderWay = false
}

export function isKnotportCloudSignOutUnderWay(): boolean {
  return isUnderWay
}
