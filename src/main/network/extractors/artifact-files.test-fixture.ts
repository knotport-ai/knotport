// Builds the small on-disk artifacts the extractor and preflight tests read: WebAssembly modules
// assembled byte by byte, stored zips, and folders of files in a fresh temporary directory.
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { crc32 } from 'node:zlib'

function leb(value: number): number[] {
  const out: number[] = []
  let rest = value
  do {
    let byte = rest & 0x7f
    rest >>>= 7
    if (rest !== 0) {
      byte |= 0x80
    }
    out.push(byte)
  } while (rest !== 0)
  return out
}

function name(text: string): number[] {
  const bytes = [...Buffer.from(text, 'utf8')]
  return [...leb(bytes.length), ...bytes]
}

function section(id: number, body: number[]): number[] {
  return [id, ...leb(body.length), ...body]
}

/** A valid module whose functions are all `() -> ()`, with the given imports and exports. */
export function buildWasmModule(options: {
  exports: readonly string[]
  imports?: readonly { module: string; name: string }[]
}): Uint8Array {
  const imports = options.imports ?? []
  const types = section(1, [1, 0x60, 0, 0])
  const importSection = imports.length
    ? section(2, [
        ...leb(imports.length),
        ...imports.flatMap((i) => [...name(i.module), ...name(i.name), 0, 0])
      ])
    : []
  const functions = section(3, [...leb(options.exports.length), ...options.exports.map(() => 0)])
  const exportSection = section(7, [
    ...leb(options.exports.length),
    ...options.exports.flatMap((exported, index) => [
      ...name(exported),
      0,
      ...leb(imports.length + index)
    ])
  ])
  const code = section(10, [
    ...leb(options.exports.length),
    ...options.exports.flatMap(() => [2, 0, 0x0b])
  ])
  return new Uint8Array([
    0x00,
    0x61,
    0x73,
    0x6d,
    1,
    0,
    0,
    0,
    ...types,
    ...importSection,
    ...functions,
    ...exportSection,
    ...code
  ])
}

/** A zip of stored (uncompressed) entries, which may name unsafe paths on purpose. */
export function buildStoredZip(entries: readonly { path: string; body: string }[]): Uint8Array {
  const locals: Buffer[] = []
  const centrals: Buffer[] = []
  let offset = 0
  for (const entry of entries) {
    const body = Buffer.from(entry.body, 'utf8')
    const path = Buffer.from(entry.path, 'utf8')
    const crc = crc32(body)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(body.length, 18)
    local.writeUInt32LE(body.length, 22)
    local.writeUInt16LE(path.length, 26)
    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt32LE(crc, 16)
    central.writeUInt32LE(body.length, 20)
    central.writeUInt32LE(body.length, 24)
    central.writeUInt16LE(path.length, 28)
    central.writeUInt32LE((0o100644 << 16) >>> 0, 38)
    central.writeUInt32LE(offset, 42)
    locals.push(local, path, body)
    centrals.push(central, path)
    offset += 30 + path.length + body.length
  }
  const directory = Buffer.concat(centrals)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(entries.length, 8)
  end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(directory.length, 12)
  end.writeUInt32LE(offset, 16)
  return new Uint8Array(Buffer.concat([...locals, directory, end]))
}

export type TempArtifactDir = { readonly root: string; readonly cleanup: () => Promise<void> }

/** Writes files under a fresh temporary folder; returns its path and a cleanup. */
export async function writeArtifactFiles(
  files: Readonly<Record<string, string | Uint8Array>>
): Promise<TempArtifactDir> {
  const base = await mkdtemp(join(tmpdir(), 'kp-artifact-'))
  const root = join(base, 'artifact')
  await mkdir(root)
  for (const [path, body] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true })
    await writeFile(join(root, path), body)
  }
  return { root, cleanup: () => rm(base, { recursive: true, force: true }) }
}
