import { parse } from 'yaml'
import { compareAppVersions } from '../../../shared/app-lifecycle/identity/app-version'
import { MAIN_RELEASE_REPO } from '../../../shared/updater/release-channel'
import { releaseSummary, type PublicMacRelease } from './public-mac-release'

const STABLE_VERSION = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/
const SHA512 = /^[A-Za-z0-9+/]{85}[AQgw]==$/
const MAX_MANIFEST_BYTES = 64 * 1024
export const PUBLIC_CDN_TIMEOUT_MS = 5000

export type PublicCdnLookup =
  | { kind: 'current' }
  | { kind: 'available'; release: PublicMacRelease }
  | { kind: 'unavailable'; reason: 'timeout' | 'unreachable' | 'http' | 'manifest' }

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object'

const record = (value: unknown): Record<string, unknown> => (isRecord(value) ? value : {})

async function readManifest(response: Response): Promise<string | null> {
  if (Number(response.headers.get('content-length') ?? 0) > MAX_MANIFEST_BYTES || !response.body) {
    await response.body?.cancel().catch(() => {})
    return null
  }
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let length = 0
  for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
    length += chunk.value.byteLength
    if (length > MAX_MANIFEST_BYTES) {
      await reader.cancel().catch(() => {})
      return null
    }
    chunks.push(chunk.value)
  }
  return Buffer.concat(chunks).toString('utf8')
}

/**
 * Turns the CDN's latest-mac.yml into a release, as strictly as GitHub's asset listing is checked.
 * The CDN is flat, so electron-updater later reads this same manifest and resolves the archive
 * and both blockmaps beside it; its SHA-512 must then match the one accepted here.
 */
export function parsePublicMacCdnManifest(base: string, text: string): PublicMacRelease | null {
  let manifest: Record<string, unknown>
  try {
    manifest = record(parse(text))
  } catch {
    return null
  }
  const { version, files, path, sha512, releaseDate, releaseNotes } = manifest
  if (typeof version !== 'string' || !STABLE_VERSION.test(version) || !Array.isArray(files)) {
    return null
  }
  const file = files.length === 1 ? record(files[0]) : {}
  const name = `Knotport-${version}-arm64-mac.zip`
  if (
    file.url !== name ||
    (path !== undefined && path !== name) ||
    typeof file.size !== 'number' ||
    !Number.isSafeInteger(file.size) ||
    file.size <= 0 ||
    typeof file.sha512 !== 'string' ||
    !SHA512.test(file.sha512) ||
    (sha512 !== undefined && sha512 !== file.sha512)
  ) {
    return null
  }
  return {
    version,
    origin: 'cdn',
    releaseUrl: `https://github.com/${MAIN_RELEASE_REPO}/releases/tag/v${version}`,
    installerUrl: `${base}/Knotport-${version}-arm64.dmg`,
    feedUrl: base,
    releasedAt: typeof releaseDate === 'string' ? Date.parse(releaseDate) : Number.NaN,
    summary: releaseSummary(releaseNotes),
    zip: { name, size: file.size, sha512: file.sha512 }
  }
}

export async function checkPublicMacCdnRelease(
  base: string,
  installedVersion: string,
  request: typeof fetch
): Promise<PublicCdnLookup> {
  let text: string | null
  try {
    const response = await request(`${base}/latest-mac.yml`, {
      credentials: 'omit',
      redirect: 'error',
      signal: AbortSignal.timeout(PUBLIC_CDN_TIMEOUT_MS)
    })
    if (response.status !== 200) {
      await response.body?.cancel().catch(() => {})
      return { kind: 'unavailable', reason: 'http' }
    }
    text = await readManifest(response)
  } catch (error) {
    const timedOut = error instanceof Error && error.name === 'TimeoutError'
    return { kind: 'unavailable', reason: timedOut ? 'timeout' : 'unreachable' }
  }
  const release = text === null ? null : parsePublicMacCdnManifest(base, text)
  if (!release) {
    return { kind: 'unavailable', reason: 'manifest' }
  }
  return compareAppVersions(release.version, installedVersion) <= 0
    ? { kind: 'current' }
    : { kind: 'available', release }
}
