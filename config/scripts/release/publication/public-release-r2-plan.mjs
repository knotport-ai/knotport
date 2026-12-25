import { createHash } from 'node:crypto'
import { createReadStream, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { parse } from 'yaml'
import { blockmapName, verifyBlockmapMatchesArchive } from './public-mac-blockmap.mjs'

// Manifests change with every release and must reach installed apps within a minute.
export const MANIFEST_CACHE_CONTROL = 'no-cache, max-age=60'
// Versioned downloads never change once published, so the edge may keep them for a year.
export const IMMUTABLE_CACHE_CONTROL = 'public, max-age=31536000, immutable'

const STABLE_VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/
export const DEFAULT_UPDATE_FEED_URL = 'https://downloads.knotport.com/releases/desktop'

// The blockmap is gzip data that electron-updater unzips itself, so it must never be sent
// with Content-Encoding. Only these release files may be mirrored.
const FILE_TYPES = [
  [/\.ya?ml$/, 'manifest', 'text/yaml; charset=utf-8'],
  [/\.json$/, 'manifest', 'application/json'],
  [/\.dmg$/, 'immutable', 'application/x-apple-diskimage'],
  [/\.zip$/, 'immutable', 'application/zip'],
  [/\.blockmap$/, 'immutable', 'application/octet-stream'],
  [/\.deb$/, 'immutable', 'application/vnd.debian.binary-package'],
  [/\.rpm$/, 'immutable', 'application/x-rpm'],
  [/\.AppImage$/, 'immutable', 'application/octet-stream'],
  [/\.apk$/, 'immutable', 'application/vnd.android.package-archive']
]

/** Cache class and content type of a release file, or null when it must not be mirrored. */
export function classifyReleaseFile(name) {
  const match = FILE_TYPES.find(([pattern]) => pattern.test(name))
  if (!match) {
    return null
  }
  const [, kind, contentType] = match
  return {
    kind,
    contentType,
    cacheControl: kind === 'manifest' ? MANIFEST_CACHE_CONTROL : IMMUTABLE_CACHE_CONTROL
  }
}

/** Splits the public feed URL into the bucket key prefix it serves. */
export function parseFeedUrl(value) {
  let url
  try {
    url = new URL(value)
  } catch {
    throw new Error('The update feed URL is not a valid URL')
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
    throw new Error('The update feed URL must be a plain https URL')
  }
  const prefix = url.pathname.replace(/^\/+|\/+$/g, '')
  return { base: `${url.origin}${prefix ? `/${prefix}` : ''}`, prefix }
}

const FEED_OFF = new Set(['off', 'none', '0', 'false'])

/**
 * The update feed a release build embeds, checked before the build starts: unset keeps the
 * app's default CDN, `off` ships GitHub Releases alone, and anything else must be a plain https URL.
 */
export function releaseBuildFeedUrl(value) {
  const trimmed = value?.trim()
  if (!trimmed) {
    return undefined
  }
  return FEED_OFF.has(trimmed.toLowerCase()) ? 'off' : parseFeedUrl(trimmed).base
}

export function macReleaseNames(version) {
  const zip = `Knotport-${version}-arm64-mac.zip`
  return {
    dmg: `Knotport-${version}-arm64.dmg`,
    zip,
    blockmap: blockmapName(zip),
    manifest: 'latest-mac.yml'
  }
}

/** Release files for one version in a directory; the full Mac set is required. */
export function releaseFileNames(names, version) {
  if (!STABLE_VERSION.test(version)) {
    throw new Error('Expected a stable version such as 0.1.11')
  }
  const mac = Object.values(macReleaseNames(version))
  const missing = mac.filter((name) => !names.includes(name))
  if (missing.length) {
    throw new Error(`Missing release files: ${missing.join(', ')}`)
  }
  const versioned = new RegExp(`^Knotport-${version.replaceAll('.', '\\.')}-[A-Za-z0-9_.-]+$`)
  const manifests = /^latest(?:-[a-z0-9-]+)?\.(?:yml|json)$/
  return names
    .filter((name) => (versioned.test(name) || manifests.test(name)) && classifyReleaseFile(name))
    .sort()
}

async function sha256(path) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) {
    hash.update(chunk)
  }
  return hash.digest('hex')
}

/** Checks that latest-mac.yml names this archive with its exact size and SHA-512. */
export async function verifyMacFeed(directory, version) {
  const names = macReleaseNames(version)
  const manifest = parse(readFileSync(join(directory, names.manifest), 'utf8'))
  const file =
    Array.isArray(manifest?.files) && manifest.files.length === 1 ? manifest.files[0] : {}
  const size = statSync(join(directory, names.zip)).size
  const digest = createHash('sha512')
  for await (const chunk of createReadStream(join(directory, names.zip))) {
    digest.update(chunk)
  }
  if (
    manifest?.version !== version ||
    file.url !== names.zip ||
    file.size !== size ||
    file.sha512 !== digest.digest('base64') ||
    (manifest.path !== undefined && manifest.path !== names.zip)
  ) {
    throw new Error('latest-mac.yml does not describe this version’s archive')
  }
  await verifyBlockmapMatchesArchive(
    join(directory, names.zip),
    join(directory, names.blockmap),
    size
  )
}

/** Reads and hashes the release files of one version from a local directory. */
export async function readReleaseFiles(directory, version) {
  const names = releaseFileNames(readdirSync(directory), version)
  const files = []
  for (const name of names) {
    const path = join(directory, name)
    files.push({ name, path, size: statSync(path).size, sha256: await sha256(path) })
  }
  return files
}

/**
 * Lays the files out flat under the feed prefix, the layout electron-updater's generic provider
 * reads: the previous version's blockmap then sits beside the new archive. Downloads upload
 * first and manifests last, so no client reads a manifest before the files it names exist.
 * Without `promote`, only the versioned downloads are staged and the live manifests stay put.
 */
export function planReleaseSync({ files, prefix, promote = true }) {
  const entries = files.map((file) => {
    const type = classifyReleaseFile(file.name)
    if (!type) {
      throw new Error(`Refusing to mirror ${file.name}`)
    }
    return { ...file, ...type, key: prefix ? `${prefix}/${file.name}` : file.name }
  })
  const rank = (entry) => (entry.kind === 'manifest' ? 1 : 0)
  return entries
    .filter((entry) => promote || entry.kind !== 'manifest')
    .sort((a, b) => rank(a) - rank(b) || a.key.localeCompare(b.key))
}
