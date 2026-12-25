import { isValidAppVersion } from '../../../shared/app-lifecycle/identity/app-version'
import { recordUpdaterLifecycle } from '../updater-lifecycle-diagnostics'
import { checkPublicMacCdnRelease } from './public-mac-cdn-release'
import {
  checkPublicMacRelease,
  supportsPublicMacRelease,
  type PublicReleaseResult
} from './public-mac-release'

export const PUBLIC_UPDATE_CDN_ENV = 'KNOTPORT_UPDATE_CDN_URL'
export const DEFAULT_PUBLIC_UPDATE_CDN_URL = 'https://downloads.knotport.com/releases/desktop'
/** After a CDN failure, checks and downloads use GitHub alone for this long. */
export const PUBLIC_CDN_RETRY_AFTER_MS = 60 * 60 * 1000
const DISABLED = new Set(['off', 'none', '0', 'false'])

/** A plain https feed base without a trailing slash, or null. */
export function normalizeCdnBase(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) {
    return null
  }
  let url: URL
  try {
    url = new URL(value.trim())
  } catch {
    return null
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
    return null
  }
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}`
}

const isDisabled = (value: string | null | undefined): boolean =>
  typeof value === 'string' && DISABLED.has(value.trim().toLowerCase())

/**
 * The CDN feed to try first, or null for GitHub alone. Builds take the URL from
 * KNOTPORT_UPDATE_CDN_URL at build time. At runtime the same variable can always turn the CDN
 * off; only contributor builds may point it elsewhere, so official builds keep the feed they
 * shipped with whatever the user environment holds.
 */
export function resolvePublicUpdateCdnBase(options: {
  env: Record<string, string | undefined>
  buildValue: string | null | undefined
  officialBuild: boolean
}): string | null {
  const runtime = options.env[PUBLIC_UPDATE_CDN_ENV]
  if (isDisabled(runtime) || isDisabled(options.buildValue)) {
    return null
  }
  const override = options.officialBuild ? null : normalizeCdnBase(runtime)
  return override ?? normalizeCdnBase(options.buildValue) ?? DEFAULT_PUBLIC_UPDATE_CDN_URL
}

function configuredCdnBase(): string | null {
  return resolvePublicUpdateCdnBase({
    env: process.env,
    buildValue: typeof KNOTPORT_UPDATE_CDN_URL !== 'undefined' ? KNOTPORT_UPDATE_CDN_URL : null,
    officialBuild:
      typeof KNOTPORT_BUILD_IDENTITY !== 'undefined' && KNOTPORT_BUILD_IDENTITY !== null
  })
}

/**
 * Finds the public release on the CDN first and on GitHub Releases otherwise. Any CDN failure
 * falls back to GitHub, and a CDN that reports no update still defers to GitHub, so a mirror
 * that has not been synced yet can never hide a newer release.
 */
export class PublicUpdateOrigins {
  private cdnFailedAt: number | null = null

  constructor(
    private readonly cdnBase: () => string | null = configuredCdnBase,
    private readonly now: () => number = Date.now
  ) {}

  /** The CDN base unless it is off or failed within the last hour. */
  cdn(): string | null {
    const base = this.cdnBase()
    const coolingDown =
      this.cdnFailedAt !== null && this.now() - this.cdnFailedAt < PUBLIC_CDN_RETRY_AFTER_MS
    return base && !coolingDown ? base : null
  }

  recordCdnFailure(reason: string): void {
    this.cdnFailedAt = this.now()
    recordUpdaterLifecycle('public_cdn_unavailable', { reason }, { level: 'warn' })
  }

  /** A recorded CDN failure sends the next lookup straight to GitHub, through the cool-down. */
  async find(
    installedVersion: string,
    request: typeof fetch,
    platform: string = process.platform,
    arch: string = process.arch
  ): Promise<PublicReleaseResult> {
    if (!supportsPublicMacRelease(platform, arch)) {
      return { kind: 'unsupported' }
    }
    if (!isValidAppVersion(installedVersion)) {
      return { kind: 'unreachable' }
    }
    const base = this.cdn()
    if (base) {
      const cdn = await checkPublicMacCdnRelease(base, installedVersion, request)
      if (cdn.kind === 'available') {
        this.cdnFailedAt = null
        return cdn
      }
      if (cdn.kind === 'current') {
        this.cdnFailedAt = null
        const github = await checkPublicMacRelease(installedVersion, platform, arch, request)
        return github.kind === 'available' ? github : { kind: 'current' }
      }
      this.recordCdnFailure(cdn.reason)
    }
    return checkPublicMacRelease(installedVersion, platform, arch, request)
  }
}
