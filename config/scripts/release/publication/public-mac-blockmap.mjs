import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'

// electron-updater fetches `<archive>.blockmap` beside the ZIP for differential downloads.
// The builder writes it as a separate file, so latest-mac.yml carries no blockMapSize.
export function blockmapName(archiveName) {
  return `${archiveName}.blockmap`
}

/** Parses a gzip blockmap and requires its blocks to cover exactly `archiveSize` bytes. */
export function parseBlockmap(bytes, archiveSize) {
  let map
  try {
    map = JSON.parse(gunzipSync(bytes).toString('utf8'))
  } catch {
    throw new Error('Update blockmap is not a gzip JSON blockmap')
  }
  const entry = Array.isArray(map?.files) && map.files.length === 1 ? map.files[0] : null
  if (
    !entry ||
    typeof map.version !== 'string' ||
    entry.offset !== 0 ||
    !Array.isArray(entry.sizes) ||
    !Array.isArray(entry.checksums) ||
    entry.sizes.length === 0 ||
    entry.sizes.length !== entry.checksums.length
  ) {
    throw new Error('Unexpected update blockmap layout')
  }
  let covered = 0
  for (const [index, size] of entry.sizes.entries()) {
    if (!Number.isSafeInteger(size) || size <= 0 || typeof entry.checksums[index] !== 'string') {
      throw new Error('Unexpected update blockmap layout')
    }
    covered += size
  }
  if (covered !== archiveSize) {
    throw new Error('Update blockmap does not describe the update archive')
  }
  return map
}

/** The installed electron-builder's own blockmap writer, so verification matches packaging. */
export function installedBlockmapBuilder() {
  const require = createRequire(import.meta.url)
  const builder = createRequire(require.resolve('electron-builder/package.json'))
  const lib = createRequire(builder.resolve('app-builder-lib/package.json'))
  return lib('./out/targets/blockmap/blockmap').buildBlockMap
}

/**
 * Rebuilds the archive's blockmap and requires the published one to list the same blocks.
 * A blockmap from another build has the wrong checksums, and a differential download
 * planned from it would fail its SHA-512 check before falling back to a full download.
 */
export async function verifyBlockmapMatchesArchive(
  archivePath,
  blockmapPath,
  archiveSize,
  buildBlockMap = installedBlockmapBuilder()
) {
  const published = parseBlockmap(await readFile(blockmapPath), archiveSize)
  const scratch = await mkdtemp(join(tmpdir(), 'knotport-blockmap-'))
  try {
    const rebuiltPath = join(scratch, 'archive.blockmap')
    await buildBlockMap(archivePath, 'gzip', rebuiltPath)
    const rebuilt = parseBlockmap(await readFile(rebuiltPath), archiveSize)
    if (JSON.stringify(rebuilt) !== JSON.stringify(published)) {
      throw new Error('Update blockmap does not match the update archive')
    }
  } finally {
    await rm(scratch, { recursive: true, force: true })
  }
  return published
}
