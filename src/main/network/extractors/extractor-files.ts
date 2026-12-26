// The file set an extractor reads: a bounded, async walk of a file or folder, with each file's
// first bytes, and bounded reads and streaming SHA-256 on demand. Symlinks are never followed and
// hidden or dependency folders are skipped, so a walk stays inside what the user dropped.
import { createHash } from 'node:crypto'
import { lstat, open, readdir } from 'node:fs/promises'
import { basename, join } from 'node:path'

export const EXTRACT_LIMITS = {
  maxFiles: 512,
  maxDepth: 12,
  headBytes: 4096,
  maxTextBytes: 2 * 1024 * 1024
} as const

const SKIPPED_DIRECTORIES = new Set(['node_modules', '.git', '.hg', '.svn', '__pycache__'])

export type ExtractorFile = {
  /** The path inside the dropped item, with forward slashes. */
  readonly logicalPath: string
  /** Where it is on disk, or null for pasted text. */
  readonly absolutePath: string | null
  readonly byteLength: number
  /** Its first bytes, up to `EXTRACT_LIMITS.headBytes`. */
  readonly head: Uint8Array
  /** Pasted text keeps its whole body here. */
  readonly inline?: Uint8Array
}

export type ExtractorFileSet = {
  readonly rootName: string
  readonly isDirectory: boolean
  readonly files: readonly ExtractorFile[]
  /** Paths left out: symlinks, special files, or past the file limit. */
  readonly skipped: readonly string[]
  readonly truncated: boolean
}

async function readHead(path: string, bytes: number): Promise<Uint8Array> {
  const handle = await open(path, 'r')
  try {
    const buffer = Buffer.alloc(bytes)
    const { bytesRead } = await handle.read(buffer, 0, bytes, 0)
    return buffer.subarray(0, bytesRead)
  } finally {
    await handle.close()
  }
}

/** Up to `maxBytes` from `offset`, for parsers that seek, such as the WASM and zip readers. */
export async function readFileRange(
  file: ExtractorFile,
  offset: number,
  length: number
): Promise<Uint8Array> {
  if (file.inline) {
    return file.inline.subarray(offset, offset + length)
  }
  if (!file.absolutePath) {
    return new Uint8Array()
  }
  const handle = await open(file.absolutePath, 'r')
  try {
    const buffer = Buffer.alloc(Math.max(0, Math.min(length, file.byteLength - offset)))
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, offset)
    return buffer.subarray(0, bytesRead)
  } finally {
    await handle.close()
  }
}

/** A file's text, or null when it is larger than `maxBytes` and so is not parsed. */
export async function readFileText(
  file: ExtractorFile,
  maxBytes: number = EXTRACT_LIMITS.maxTextBytes
): Promise<string | null> {
  if (file.byteLength > maxBytes) {
    return null
  }
  const bytes = await readFileRange(file, 0, file.byteLength)
  return new TextDecoder('utf-8', { fatal: false }).decode(bytes).replace(/^\uFEFF/, '')
}

/** Streaming SHA-256 of a file's bytes. */
export async function hashExtractorFile(file: ExtractorFile): Promise<string> {
  const hash = createHash('sha256')
  if (file.inline) {
    return hash.update(file.inline).digest('hex')
  }
  if (!file.absolutePath) {
    return hash.digest('hex')
  }
  const handle = await open(file.absolutePath, 'r')
  try {
    for await (const chunk of handle.createReadStream({ highWaterMark: 256 * 1024 })) {
      hash.update(chunk)
    }
  } finally {
    await handle.close()
  }
  return hash.digest('hex')
}

async function walk(
  root: string,
  relative: string,
  depth: number,
  out: { files: ExtractorFile[]; skipped: string[]; truncated: boolean }
): Promise<void> {
  const entries = await readdir(join(root, relative), { withFileTypes: true })
  entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
  for (const entry of entries) {
    const logicalPath = relative ? `${relative}/${entry.name}` : entry.name
    if (entry.name.startsWith('.') || SKIPPED_DIRECTORIES.has(entry.name)) {
      continue
    }
    if (out.files.length >= EXTRACT_LIMITS.maxFiles) {
      out.truncated = true
      return
    }
    if (entry.isDirectory()) {
      if (depth >= EXTRACT_LIMITS.maxDepth) {
        out.skipped.push(logicalPath)
        continue
      }
      await walk(root, logicalPath, depth + 1, out)
    } else if (entry.isFile()) {
      const absolutePath = join(root, logicalPath)
      const stats = await lstat(absolutePath)
      out.files.push({
        logicalPath,
        absolutePath,
        byteLength: stats.size,
        head: await readHead(absolutePath, EXTRACT_LIMITS.headBytes)
      })
    } else {
      out.skipped.push(logicalPath)
    }
  }
}

/** Collects a file or folder. A symlink at the top is refused rather than followed. */
export async function collectExtractorFiles(path: string): Promise<ExtractorFileSet> {
  const stats = await lstat(path)
  const rootName = basename(path)
  if (stats.isSymbolicLink()) {
    throw new Error('Symlinks cannot be published; drop the file or folder it points to.')
  }
  if (stats.isFile()) {
    return {
      rootName,
      isDirectory: false,
      files: [
        {
          logicalPath: rootName,
          absolutePath: path,
          byteLength: stats.size,
          head: await readHead(path, EXTRACT_LIMITS.headBytes)
        }
      ],
      skipped: [],
      truncated: false
    }
  }
  if (!stats.isDirectory()) {
    throw new Error('Only regular files and folders can be published.')
  }
  const out: { files: ExtractorFile[]; skipped: string[]; truncated: boolean } = {
    files: [],
    skipped: [],
    truncated: false
  }
  await walk(path, '', 0, out)
  return { rootName, isDirectory: true, ...out }
}

/** Pasted text as a one-file set, such as a JSON manifest or an OpenAPI document. */
export function inlineExtractorFiles(name: string, text: string): ExtractorFileSet {
  const bytes = new TextEncoder().encode(text)
  return {
    rootName: name,
    isDirectory: false,
    files: [
      {
        logicalPath: name,
        absolutePath: null,
        byteLength: bytes.byteLength,
        head: bytes.subarray(0, EXTRACT_LIMITS.headBytes),
        inline: bytes
      }
    ],
    skipped: [],
    truncated: false
  }
}

export function fileBaseName(file: ExtractorFile): string {
  const slash = file.logicalPath.lastIndexOf('/')
  return (slash !== -1 ? file.logicalPath.slice(slash + 1) : file.logicalPath).toLowerCase()
}

export function headStartsWith(file: ExtractorFile, magic: readonly number[]): boolean {
  return magic.every((byte, index) => file.head[index] === byte)
}
