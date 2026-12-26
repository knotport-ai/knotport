// Zip, tar and tar.gz listings with a SHA-256 for every regular file, read as streams and never
// extracted to disk. Unsafe entries (paths that climb out, absolute paths, links, devices) are kept
// apart for preflight to refuse, and an entry that inflates past its declared size stops the read.
import { createHash } from 'node:crypto'
import { open } from 'node:fs/promises'
import { createGunzip, createInflateRaw } from 'node:zlib'
import { isSafeLogicalPath } from '../../../shared/network/artifact-envelope'
import { headStartsWith, readFileRange, type ExtractorFile } from './extractor-files'
import { readTarStream } from './archive-tar-stream'

export const ARCHIVE_LIMITS = {
  maxEntries: 1000,
  maxTotalBytes: 200 * 1024 * 1024,
  maxEntryBytes: 25 * 1024 * 1024
} as const

export type ArchiveEntry = {
  readonly path: string
  readonly sha256: string
  readonly byteLength: number
}
export type UnsafeArchiveEntry = {
  readonly path: string
  readonly reason: 'path' | 'link' | 'special' | 'encrypted' | 'size'
}

export type ArchiveListing = {
  readonly format: 'zip' | 'tar' | 'tar.gz'
  readonly entries: readonly ArchiveEntry[]
  readonly unsafe: readonly UnsafeArchiveEntry[]
  readonly totalBytes: number
  readonly truncated: boolean
}

const ZIP_MAGIC = [0x50, 0x4b, 0x03, 0x04] as const
const GZIP_MAGIC = [0x1f, 0x8b] as const

export function archiveFormatOf(file: ExtractorFile): ArchiveListing['format'] | null {
  const name = file.logicalPath.toLowerCase()
  if (name.endsWith('.zip') && headStartsWith(file, ZIP_MAGIC)) {
    return 'zip'
  }
  if (/\.(?:tar\.gz|tgz)$/.test(name) && headStartsWith(file, GZIP_MAGIC)) {
    return 'tar.gz'
  }
  const magic = new TextDecoder().decode(file.head.subarray(257, 262))
  return name.endsWith('.tar') && magic === 'ustar' ? 'tar' : null
}

export function classifyArchivePath(path: string): string | null {
  const name = path.replace(/\/+$/, '')
  return isSafeLogicalPath(name) ? name : null
}

type ZipRecord = {
  name: string
  method: number
  flags: number
  compressedSize: number
  size: number
  localOffset: number
  mode: number
}

function readCentralDirectory(bytes: Buffer, count: number): ZipRecord[] {
  const records: ZipRecord[] = []
  let at = 0
  for (let index = 0; index < count && at + 46 <= bytes.length; index += 1) {
    if (bytes.readUInt32LE(at) !== 0x02014b50) {
      break
    }
    const nameLength = bytes.readUInt16LE(at + 28)
    const extraLength = bytes.readUInt16LE(at + 30)
    const commentLength = bytes.readUInt16LE(at + 32)
    records.push({
      flags: bytes.readUInt16LE(at + 8),
      method: bytes.readUInt16LE(at + 10),
      compressedSize: bytes.readUInt32LE(at + 20),
      size: bytes.readUInt32LE(at + 24),
      mode: bytes.readUInt32LE(at + 38) >>> 16,
      localOffset: bytes.readUInt32LE(at + 42),
      name: bytes.subarray(at + 46, at + 46 + nameLength).toString('utf8')
    })
    at += 46 + nameLength + extraLength + commentLength
  }
  return records
}

async function hashZipEntry(file: ExtractorFile, record: ZipRecord): Promise<string | null> {
  if (!file.absolutePath || (record.method !== 0 && record.method !== 8)) {
    return null
  }
  const local = Buffer.from(await readFileRange(file, record.localOffset, 30))
  if (local.length < 30 || local.readUInt32LE(0) !== 0x04034b50) {
    return null
  }
  const start = record.localOffset + 30 + local.readUInt16LE(26) + local.readUInt16LE(28)
  const hash = createHash('sha256')
  let produced = 0
  const handle = await open(file.absolutePath, 'r')
  try {
    const raw = handle.createReadStream({
      start,
      end: start + Math.max(0, record.compressedSize - 1),
      autoClose: false
    })
    const source = record.method === 8 ? raw.pipe(createInflateRaw()) : raw
    for await (const chunk of source) {
      produced += chunk.length
      if (produced > record.size) {
        raw.destroy()
        return null
      }
      hash.update(chunk)
    }
  } finally {
    await handle.close()
  }
  return produced === record.size ? hash.digest('hex') : null
}

async function listZip(file: ExtractorFile): Promise<ArchiveListing> {
  const tailLength = Math.min(file.byteLength, 65_557)
  const tail = Buffer.from(await readFileRange(file, file.byteLength - tailLength, tailLength))
  const eocd = tail.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]))
  if (eocd === -1 || eocd + 22 > tail.length) {
    return { format: 'zip', entries: [], unsafe: [], totalBytes: 0, truncated: true }
  }
  const count = tail.readUInt16LE(eocd + 10)
  const size = tail.readUInt32LE(eocd + 12)
  const offset = tail.readUInt32LE(eocd + 16)
  if (count === 0xffff || offset === 0xffffffff || size > 16 * 1024 * 1024) {
    return { format: 'zip', entries: [], unsafe: [], totalBytes: 0, truncated: true }
  }
  const records = readCentralDirectory(Buffer.from(await readFileRange(file, offset, size)), count)
  const entries: ArchiveEntry[] = []
  const unsafe: UnsafeArchiveEntry[] = []
  let totalBytes = 0
  let truncated = records.length < count
  for (const record of records) {
    const path = classifyArchivePath(record.name)
    const type = record.mode & 0o170000
    if (record.name.endsWith('/') && path) {
      continue
    }
    if (!path) {
      unsafe.push({ path: record.name.slice(0, 200), reason: 'path' })
    } else if (type === 0o120000) {
      unsafe.push({ path, reason: 'link' })
    } else if (type !== 0 && type !== 0o100000) {
      unsafe.push({ path, reason: 'special' })
    } else if (record.flags & 0x1) {
      unsafe.push({ path, reason: 'encrypted' })
    } else if (
      record.size > ARCHIVE_LIMITS.maxEntryBytes ||
      totalBytes + record.size > ARCHIVE_LIMITS.maxTotalBytes
    ) {
      unsafe.push({ path, reason: 'size' })
    } else if (entries.length >= ARCHIVE_LIMITS.maxEntries) {
      truncated = true
    } else {
      const sha256 = await hashZipEntry(file, record).catch(() => null)
      if (sha256) {
        entries.push({ path, sha256, byteLength: record.size })
        totalBytes += record.size
      } else {
        unsafe.push({ path, reason: 'size' })
      }
    }
  }
  return { format: 'zip', entries, unsafe, totalBytes, truncated }
}

async function listTar(file: ExtractorFile, gzip: boolean): Promise<ArchiveListing> {
  const format = gzip ? 'tar.gz' : 'tar'
  if (!file.absolutePath) {
    return { format, entries: [], unsafe: [], totalBytes: 0, truncated: true }
  }
  const handle = await open(file.absolutePath, 'r')
  try {
    const raw = handle.createReadStream({ autoClose: false })
    const result = await readTarStream(gzip ? raw.pipe(createGunzip()) : raw, ARCHIVE_LIMITS)
    return { format, ...result }
  } finally {
    await handle.close()
  }
}

/** The listing of a zip, tar or tar.gz, or null when the file is none of them. */
export async function listArchive(file: ExtractorFile): Promise<ArchiveListing | null> {
  const format = archiveFormatOf(file)
  if (format === 'zip') {
    return listZip(file)
  }
  if (format === 'tar' || format === 'tar.gz') {
    return listTar(file, format === 'tar.gz').catch(() => ({
      format,
      entries: [],
      unsafe: [],
      totalBytes: 0,
      truncated: true
    }))
  }
  return null
}
