import { UPSTREAM_SERVICES_ENABLED } from '../upstream-services/upstream-services'
import { MAIN_RELEASE_REPO } from './release-channel'

export const KNOTPORT_DOWNLOADS_URL = `https://github.com/${MAIN_RELEASE_REPO}/releases/latest`

/** The Linux packages carry no update feed, so a check could only fail; send people to the downloads. */
export function updatesManuallyOnLinux(platform: string | undefined): boolean {
  return platform === 'linux' && !UPSTREAM_SERVICES_ENABLED
}
