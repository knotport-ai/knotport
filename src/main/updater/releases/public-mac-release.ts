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
  /** Where electron-updater downloads from; absent means GitHub Releases. */
  origin?: 'cdn' | 'github'
  releaseUrl: string
  installerUrl: string
  feedUrl: string
  releasedAt: number
  summary?: string
  missingAsset?: 'zip' | 'manifest'
  /** `sha512` is known when the release came from a manifest rather than the GitHub API. */
  zip: { name: string; size: number; sha512?: string } | null
  /** Terminal service protocol the verified manifest declares, rechecked before installing. */
  daemonProtocolVersion?: number
}

export type PublicReleaseResult =
  | { kind: 'current' }
  | { kind: 'available'; release: PublicMacRelease }
  | {
      kind:
        | 'missing-installer'
        | 'unsupported'
        | 'no-stable'
        | 'rate-limit'
        | 'timeout'
        | 'unreachable'
    }

export function supportsPublicMacRelease(platform: string, arch: string): boolean {
  return platform === 'darwin' && arch === 'arm64'
}

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : {}
}

// Render a short plain-text excerpt only. Release notes cannot supply links or media
// to the updater. The full notes are always opened at the verified release URL.
export function releaseSummary(body: unknown): string | undefined {
  if (typeof body !== 'string') {
    return undefined
  }
  const lines = body.slice(0, 16_384).split(/\r?\n/)
  const heading = lines.findIndex((line) => /^#{1,6}\s+what['’]s new\s*$/i.test(line.trim()))
  const excerpt: string[] = []
  for (const line of lines.slice(heading + 1)) {
    if (/^#{1,6}\s/.test(line) && (heading !== -1 || excerpt.length)) {
      break
    }
    const text = line.trim()
    if (!text || /^(?:#|!\[|<|\[download\b|https?:\/\/)/i.test(text)) {
      continue
    }
    const plain = text
      .replace(/^[-*+]\s+/, '')
      .replace(/\[([^\]\n]{1,256})\]\([^)\n]{1,2048}\)/g, '$1')
      .replace(/\*\*|`/g, '')
      .trim()
    if (plain) {
      excerpt.push(plain)
    }
    if (excerpt.length === 2) {
      break
    }
  }
  const summary = excerpt.join(' ')
  const chars = Array.from(summary)
  return chars.length > 320 ? `${chars.slice(0, 319).join('').trimEnd()}…` : summary || undefined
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
      published_at,
      body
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
    const manifest = findAsset('latest-mac.yml')
    return {
      kind: 'available',
      release: {
        version,
        releaseUrl,
        installerUrl: `${feedUrl}/${installerName}`,
        summary: releaseSummary(body),
        feedUrl,
        releasedAt: typeof published_at === 'string' ? Date.parse(published_at) : Number.NaN,
        ...(!zip
          ? { missingAsset: 'zip' as const }
          : !manifest
            ? { missingAsset: 'manifest' as const }
            : {}),
        zip:
          zip && typeof zip.size === 'number' && manifest ? { name: zipName, size: zip.size } : null
      }
    }
  } catch (error) {
    if (error instanceof Error && error.name === 'TimeoutError') {
      return { kind: 'timeout' }
    }
    return { kind: 'unreachable' }
  }
}

/** Constrain electron-updater's resolved files before it can download anything. */
export function matchesPublicMacUpdate(release: PublicMacRelease, updateInfo: unknown): boolean {
  return publicMacManifestProblem(release, updateInfo) === null
}

export function publicMacManifestProblem(
  release: PublicMacRelease,
  updateInfo: unknown
): string | null {
  const { version, files, path, sha512 } = record(updateInfo)
  const zip = release.zip
  if (!zip || version !== release.version || !Array.isArray(files) || files.length !== 1) {
    return 'manifest-mismatch'
  }
  const file = record(files[0])
  if (file.url !== zip.name || (path !== undefined && path !== zip.name)) {
    return 'archive-name'
  }
  if (file.size !== zip.size) {
    return 'archive-size'
  }
  if (
    typeof file.sha512 !== 'string' ||
    !/^[A-Za-z0-9+/]{85}[AQgw]==$/.test(file.sha512) ||
    (sha512 !== undefined && sha512 !== file.sha512) ||
    (zip.sha512 !== undefined && zip.sha512 !== file.sha512)
  ) {
    return 'archive-sha512'
  }
  return null
}

/** The same release on GitHub, which must hold the identical archive the CDN described. */
export function githubCopyOfPublicRelease(release: PublicMacRelease): PublicMacRelease {
  const tag = `v${release.version}`
  const feedUrl = `${RELEASES}/download/${tag}`
  return {
    ...release,
    origin: 'github',
    releaseUrl: `${RELEASES}/tag/${tag}`,
    installerUrl: `${feedUrl}/Knotport-${release.version}-arm64.dmg`,
    feedUrl
  }
}
