import { cleanCloudServiceOrigin } from '../../../shared/network/cloud-service-url'
import type {
  KnotportAccountPortalOpenResult,
  KnotportAccountPortalSection
} from '../../../shared/knotport-profiles/knotport-profiles'
import {
  getKnotportCloudAuthConfig,
  isPackagedKnotportBuild
} from '../cloud-auth/profile-cloud-auth-config'

const DEFAULT_PORTAL_ORIGIN = 'https://knotport.com'

function usableOrigin(raw: string | undefined, allowLoopbackHttp: boolean): string | null {
  const origin = cleanCloudServiceOrigin(raw, allowLoopbackHttp)
  if (!origin) {
    return null
  }
  try {
    const parsed = new URL(origin)
    if (parsed.hostname.endsWith('.invalid')) {
      return null
    }
    return parsed.origin
  } catch {
    return null
  }
}

export function resolveKnotportAccountPortalUrl(
  section: KnotportAccountPortalSection = 'account',
  env: NodeJS.ProcessEnv = process.env,
  packaged: boolean = isPackagedKnotportBuild()
): string {
  const allowLoopbackHttp = !packaged
  const configState = getKnotportCloudAuthConfig(env, packaged)
  const origin =
    usableOrigin(env.KNOTPORT_AUTH_APP_SIGN_IN_PAGE_URL, allowLoopbackHttp) ??
    usableOrigin(env.KNOTPORT_CLOUD_CONSOLE_URL, allowLoopbackHttp) ??
    usableOrigin(env.KNOTPORT_CLOUD_AUTH_URL, allowLoopbackHttp) ??
    (configState.configured
      ? (usableOrigin(configState.config.authorizeEndpoint, allowLoopbackHttp) ??
        usableOrigin(configState.config.apiBaseUrl, allowLoopbackHttp))
      : null) ??
    DEFAULT_PORTAL_ORIGIN

  const path =
    section === 'login' ? '/login' : section === 'security' ? '/account/security' : '/account'
  return new URL(path, `${origin}/`).toString()
}

export async function openKnotportAccountPortal(
  section: KnotportAccountPortalSection | undefined,
  openBrowser: (url: string) => Promise<void>,
  env: NodeJS.ProcessEnv = process.env
): Promise<KnotportAccountPortalOpenResult> {
  const url = resolveKnotportAccountPortalUrl(section ?? 'account', env)
  try {
    await openBrowser(url)
    return { status: 'opened', url }
  } catch (error) {
    return {
      status: 'failed',
      error: error instanceof Error ? error.message : String(error)
    }
  }
}
