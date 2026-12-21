import { cleanCloudServiceOrigin } from '../../network/cloud-service-url'

export type DesktopRelayPreference = {
  customMobileRelayUrl?: string | null
  disableOfficialMobileRelay?: boolean
}

export function cleanDesktopRelayOrigin(value: unknown, allowLoopbackHttp = false): string | null {
  if (typeof value !== 'string' || value.length > 2048) {
    return null
  }
  const origin = cleanCloudServiceOrigin(value, allowLoopbackHttp)
  if (!origin) {
    return null
  }
  const url = new URL(value.trim())
  const host = url.hostname.toLowerCase().replace(/\.$/, '')
  return url.username || url.password || host === 'invalid' || host.endsWith('.invalid')
    ? null
    : origin
}

export function selectDesktopRelay(
  preference: DesktopRelayPreference,
  officialOrigin: string | null
): { origin: string; custom: boolean } | null {
  if (preference.customMobileRelayUrl) {
    const origin = cleanDesktopRelayOrigin(preference.customMobileRelayUrl)
    return origin && (!preference.disableOfficialMobileRelay || origin !== officialOrigin)
      ? { origin, custom: true }
      : null
  }
  return !preference.disableOfficialMobileRelay && officialOrigin
    ? { origin: officialOrigin, custom: false }
    : null
}
