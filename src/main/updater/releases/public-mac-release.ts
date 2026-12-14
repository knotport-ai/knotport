import {
  compareAppVersions,
  isValidAppVersion
} from '../../../shared/app-lifecycle/identity/app-version'
import { MAIN_RELEASE_REPO } from '../../../shared/updater/release-channel'

const RELEASES = `https://github.com/${MAIN_RELEASE_REPO}/releases`
const LATEST = `https://api.github.com/repos/${MAIN_RELEASE_REPO}/releases/latest`
const STABLE_TAG = /^v(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/

export type PublicMacRelease = {
  version: string
  releaseUrl: string
  installerUrl: string
  feedUrl: string
  releasedAt: number
  zip: { name: string; size: number } | null
}

type PublicReleaseResult =
  | { kind: 'current' }
  | { kind: 'available'; release: PublicMacRelease }
  | { kind: 'missing-installer' | 'unsupported' | 'no-stable' | 'rate-limit' | 'unreachable' }

export function supportsPublicMacRelease(platform: string, arch: string): boolean {
  return platform === 'darwin' && arch === 'arm64'
}

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : {}
}

export async function checkPublicMacRelease(
  installedVersion: string,
  platform: string,
  arch: string,
  request: typeof fetch
): Promise<PublicReleaseResult> {
  if (!supportsPublicMacRelease(platform, arch)) {
    return { kind: 'unsupported' }
  }
  if (!isValidAppVersion(installedVersion)) {
    return { kind: 'unreachable' }
  }
  try {
    const response = await request(LATEST, {
      headers: { Accept: 'application/vnd.github+json' },
      credentials: 'omit',
      redirect: 'error',
      signal: AbortSignal.timeout(5000)
    })
    if (
      response.status === 429 ||
      (response.status === 403 &&
        (response.headers.get('x-ratelimit-remaining') === '0' ||
          response.headers.has('retry-after')))
    ) {
      return { kind: 'rate-limit' }
    }
    if (response.status === 404) {
      return { kind: 'no-stable' }
    }
    if (!response.ok) {
      return { kind: 'unreachable' }
    }
    const {
      tag_name: tag,
      html_url: releaseUrl,
      draft,
      prerelease,
      assets,
      published_at
    } = record(await response.json())
    if (draft === true || prerelease === true || (typeof tag === 'string' && tag.includes('-'))) {
      return { kind: 'no-stable' }
    }
    if (
      draft !== false ||
      prerelease !== false ||
      typeof tag !== 'string' ||
      !STABLE_TAG.test(tag) ||
      releaseUrl !== `${RELEASES}/tag/${tag}` ||
      !Array.isArray(assets)
    ) {
      return { kind: 'unreachable' }
    }
    const version = tag.slice(1)
    if (compareAppVersions(version, installedVersion) <= 0) {
      return { kind: 'current' }
    }
    const feedUrl = `${RELEASES}/download/${tag}`
    const releaseAssets = assets.map(record)
    const findAsset = (name: string) =>
      releaseAssets.find(
        (asset) =>
          asset.name === name &&
          asset.state === 'uploaded' &&
          typeof asset.size === 'number' &&
          Number.isSafeInteger(asset.size) &&
          asset.size > 0 &&
          asset.browser_download_url === `${feedUrl}/${name}`
      )
    const installerName = `Knotport-${version}-arm64.dmg`
    if (!findAsset(installerName)) {
      return { kind: 'missing-installer' }
    }
    const zipName = `Knotport-${version}-arm64-mac.zip`
    const zip = findAsset(zipName)
    return {
      kind: 'available',
      release: {
        version,
        releaseUrl,
        installerUrl: `${feedUrl}/${installerName}`,
        feedUrl,
        releasedAt: typeof published_at === 'string' ? Date.parse(published_at) : Number.NaN,
        zip:
          zip && typeof zip.size === 'number' && findAsset('latest-mac.yml')
            ? { name: zipName, size: zip.size }
            : null
      }
    }
  } catch {
    return { kind: 'unreachable' }
  }
}

/** Constrain electron-updater's resolved files before it can download anything. */
export function matchesPublicMacUpdate(release: PublicMacRelease, updateInfo: unknown): boolean {
  const { version, files, path, sha512 } = record(updateInfo)
  const zip = release.zip
  if (!zip || version !== release.version || !Array.isArray(files) || files.length !== 1) {
    return false
  }
  const file = record(files[0])
  return (
    file.url === zip.name &&
    file.size === zip.size &&
    typeof file.sha512 === 'string' &&
    /^[A-Za-z0-9+/]{85}[AQgw]==$/.test(file.sha512) &&
    (path === undefined || path === zip.name) &&
    (sha512 === undefined || sha512 === file.sha512)
  )
}
