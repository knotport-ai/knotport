// A minimal streaming tar reader: ustar headers with their prefix, pax `path` and `size` records,
// and GNU long names. File bodies are hashed as they pass and never kept.
import { createHash, type Hash } from 'node:crypto'
import type { ArchiveEntry, UnsafeArchiveEntry } from './archive-listing'

const BLOCK = 512
const MAX_META_BYTES = 64 * 1024

type Limits = {
  readonly maxEntries: number
  readonly maxTotalBytes: number
  readonly maxEntryBytes: number
}

type Pending = {
  path: string | null
  type: string
  size: number
  remaining: number
  hash: Hash | null
  meta: Buffer[] | null
}

function text(block: Buffer, start: number, length: number): string {
  const slice = block.subarray(start, start + length)
  const end = slice.indexOf(0)
  return slice.subarray(0, end !== -1 ? end : slice.length).toString('utf8')
}

function octal(block: Buffer, start: number, length: number): number {
  const value = text(block, start, length).trim()
  return value ? Number.parseInt(value, 8) : 0
}

function paxRecords(body: Buffer): Map<string, string> {
  const records = new Map<string, string>()
  let at = 0
  while (at < body.length) {
    const space = body.indexOf(0x20, at)
    const length = Number.parseInt(body.subarray(at, space).toString('utf8'), 10)
    if (space === -1 || !Number.isInteger(length) || length <= 0) {
      break
    }
    const record = body.subarray(space + 1, at + length - 1).toString('utf8')
    const equals = record.indexOf('=')
    if (equals > 0) {
      records.set(record.slice(0, equals), record.slice(equals + 1))
    }
    at += length
  }
  return records
}

/** Joins what is left of the last chunk to the next one. Entry bodies are consumed as they
 *  arrive, so the carry is always under one 512-byte block and the copy stays small. */
function withCarry(carry: Buffer, chunk: Buffer): Buffer {
  return carry.length > 0 ? Buffer.concat([carry, chunk]) : chunk
}

export async function readTarStream(
  stream: AsyncIterable<Buffer>,
  limits: Limits
): Promise<{
  entries: ArchiveEntry[]
  unsafe: UnsafeArchiveEntry[]
  totalBytes: number
  truncated: boolean
}> {
  const entries: ArchiveEntry[] = []
  const unsafe: UnsafeArchiveEntry[] = []
  let totalBytes = 0
  let truncated = false
  let buffer: Buffer = Buffer.alloc(0)
  let pending: Pending | null = null
  let nextPath: string | null = null
  let nextSize: number | null = null
  let ended = false

  const finish = (entry: Pending): void => {
    if (entry.meta) {
      const body = Buffer.concat(entry.meta).subarray(0, entry.size)
      if (entry.type === 'L') {
        nextPath = body.toString('utf8').replace(/\0+$/, '')
      } else if (entry.type === 'x') {
        const records = paxRecords(body)
        nextPath = records.get('path') ?? nextPath
        nextSize = records.has('size') ? Number(records.get('size')) : nextSize
      }
      return
    }
    if (entry.hash && entry.path) {
      entries.push({ path: entry.path, sha256: entry.hash.digest('hex'), byteLength: entry.size })
      totalBytes += entry.size
    }
  }

  const header = (block: Buffer): Pending | null => {
    if (block.every((byte) => byte === 0)) {
      ended = true
      return null
    }
    const type = String.fromCharCode(block[156] ?? 0x30)
    const prefix = text(block, 257, 6).startsWith('ustar') ? text(block, 345, 155) : ''
    const rawPath = nextPath ?? (prefix ? `${prefix}/${text(block, 0, 100)}` : text(block, 0, 100))
    const size = nextSize ?? octal(block, 124, 12)
    nextPath = null
    nextSize = null
    if (type === 'L' || type === 'x' || type === 'g') {
      const meta = size <= MAX_META_BYTES ? [] : null
      return {
        path: null,
        type,
        size,
        remaining: size,
        hash: null,
        meta: type === 'g' ? null : meta
      }
    }
    const path = rawPath.replace(/^\.\//, '').replace(/\/+$/, '')
    const safe =
      /^[^\\]*$/.test(path) &&
      path.split('/').every((part) => part !== '' && part !== '.' && part !== '..') &&
      !path.startsWith('/')
    let hash: Hash | null = null
    if (type === '5') {
      // A directory has no body to hash.
    } else if (!safe) {
      unsafe.push({ path: rawPath.slice(0, 200), reason: 'path' })
    } else if (type === '1' || type === '2') {
      unsafe.push({ path, reason: 'link' })
    } else if (type !== '0' && type !== '\0' && type !== '7') {
      unsafe.push({ path, reason: 'special' })
    } else if (size > limits.maxEntryBytes || totalBytes + size > limits.maxTotalBytes) {
      unsafe.push({ path, reason: 'size' })
    } else if (entries.length >= limits.maxEntries) {
      truncated = true
    } else {
      hash = createHash('sha256')
    }
    return { path: safe ? path : null, type, size, remaining: size, hash, meta: null }
  }

  for await (const chunk of stream) {
    buffer = withCarry(buffer, chunk)
    while (!ended) {
      if (pending) {
        const take = Math.min(pending.remaining, buffer.length)
        const body = buffer.subarray(0, take)
        pending.hash?.update(body)
        pending.meta?.push(Buffer.from(body))
        pending.remaining -= take
        buffer = buffer.subarray(take)
        if (pending.remaining > 0) {
          break
        }
        const padding = (BLOCK - (pending.size % BLOCK)) % BLOCK
        if (buffer.length < padding) {
          break
        }
        buffer = buffer.subarray(padding)
        finish(pending)
        pending = null
      }
      if (buffer.length < BLOCK) {
        break
      }
      pending = header(buffer.subarray(0, BLOCK))
      buffer = buffer.subarray(BLOCK)
    }
    if (ended) {
      break
    }
  }
  return { entries, unsafe, totalBytes, truncated: truncated || (!ended && pending !== null) }
}
