// Packs a folder into a byte-for-byte reproducible ustar archive: entries sorted by path, zero
// timestamps and owners, and only the executable bit kept from each file's mode. The same folder
// always packs to the same SHA-256, so a skill republished unchanged has an unchanged digest.
import { createHash } from 'node:crypto'
import { lstat } from 'node:fs/promises'
import { ARTIFACT_LIMITS } from '../../../shared/network/artifact-envelope'
import type { ArchiveEntry } from './archive-listing'
import { readFileRange, type ExtractorFile } from './extractor-files'

const BLOCK = 512

function writeString(header: Buffer, offset: number, length: number, value: string): void {
  header.write(value.slice(0, length), offset, length, 'utf8')
}

function writeOctal(header: Buffer, offset: number, length: number, value: number): void {
  writeString(header, offset, length, `${value.toString(8).padStart(length - 1, '0')}\0`)
}

/** ustar name and prefix for a path, or null when it cannot fit either field. */
function splitPath(path: string): { name: string; prefix: string } | null {
  if (Buffer.byteLength(path) <= 100) {
    return { name: path, prefix: '' }
  }
  for (let at = path.indexOf('/'); at > 0; at = path.indexOf('/', at + 1)) {
    const prefix = path.slice(0, at)
    const name = path.slice(at + 1)
    if (Buffer.byteLength(prefix) <= 155 && Buffer.byteLength(name) <= 100) {
      return { name, prefix }
    }
  }
  return null
}

function headerFor(path: string, size: number, executable: boolean): Buffer {
  const split = splitPath(path)
  if (!split) {
    throw new Error(`The path ${path.slice(0, 80)} is too long to pack.`)
  }
  const header = Buffer.alloc(BLOCK, 0)
  writeString(header, 0, 100, split.name)
  writeOctal(header, 100, 8, executable ? 0o755 : 0o644)
  writeOctal(header, 108, 8, 0)
  writeOctal(header, 116, 8, 0)
  writeOctal(header, 124, 12, size)
  writeOctal(header, 136, 12, 0)
  header.fill(0x20, 148, 156)
  header[156] = 0x30
  writeString(header, 257, 6, 'ustar\0')
  writeString(header, 263, 2, '00')
  writeString(header, 345, 155, split.prefix)
  const sum = header.reduce((total, byte) => total + byte, 0)
  writeString(header, 148, 8, `${sum.toString(8).padStart(6, '0')}\0 `)
  return header
}

export type PackedTar = {
  readonly bytes: Uint8Array
  readonly entries: readonly ArchiveEntry[]
}

/** Packs files into one tar no larger than one registry blob. */
export async function packDeterministicTar(files: readonly ExtractorFile[]): Promise<PackedTar> {
  const sorted = [...files].sort((a, b) => (a.logicalPath < b.logicalPath ? -1 : 1))
  const total = sorted.reduce(
    (sum, file) => sum + BLOCK + Math.ceil(file.byteLength / BLOCK) * BLOCK,
    2 * BLOCK
  )
  if (total > ARTIFACT_LIMITS.maxBlobBytes) {
    throw new Error('The folder is larger than one 25 MB archive; publish fewer or smaller files.')
  }
  const chunks: Buffer[] = []
  const entries: ArchiveEntry[] = []
  for (const file of sorted) {
    const mode = file.absolutePath ? (await lstat(file.absolutePath)).mode : 0o644
    const body = Buffer.from(await readFileRange(file, 0, file.byteLength))
    chunks.push(headerFor(file.logicalPath, body.length, (mode & 0o111) !== 0), body)
    const padding = (BLOCK - (body.length % BLOCK)) % BLOCK
    if (padding > 0) {
      chunks.push(Buffer.alloc(padding, 0))
    }
    entries.push({
      path: file.logicalPath,
      sha256: createHash('sha256').update(body).digest('hex'),
      byteLength: body.length
    })
  }
  chunks.push(Buffer.alloc(2 * BLOCK, 0))
  return { bytes: new Uint8Array(Buffer.concat(chunks)), entries }
}
