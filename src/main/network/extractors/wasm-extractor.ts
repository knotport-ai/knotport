// WebAssembly modules, read without being instantiated: the magic and version, then the import and
// export sections. Exported functions become operations; imports decide the risk facts, since a
// module can only reach what its host hands it.
import type { ArtifactRiskFacts } from '../../../shared/network/artifact-envelope'
import { mergeArtifactRiskFacts } from '../../../shared/network/artifact-risk'
import { fileBaseName, headStartsWith, readFileRange, type ExtractorFile } from './extractor-files'
import type { ArtifactExtractor } from './extractor-types'

const WASM_MAGIC = [0x00, 0x61, 0x73, 0x6d] as const
const IMPORT_SECTION = 2
const EXPORT_SECTION = 7
const MAX_SECTION_BYTES = 4 * 1024 * 1024
const MAX_SECTIONS = 1024
const MAX_OPERATIONS = 256

class Cursor {
  offset = 0
  constructor(readonly bytes: Uint8Array) {}
  byte(): number {
    if (this.offset >= this.bytes.length) {
      throw new RangeError('Truncated WASM section')
    }
    return this.bytes[this.offset++] ?? 0
  }
  leb(): number {
    let result = 0
    let scale = 1
    for (let index = 0; index < 10; index += 1) {
      const byte = this.byte()
      result += (byte & 0x7f) * scale
      if ((byte & 0x80) === 0) {
        return result
      }
      scale *= 128
    }
    throw new RangeError('Malformed WASM integer')
  }
  name(): string {
    const length = this.leb()
    if (length > 1024 || this.offset + length > this.bytes.length) {
      throw new RangeError('Malformed WASM name')
    }
    const text = new TextDecoder().decode(this.bytes.subarray(this.offset, this.offset + length))
    this.offset += length
    return text
  }
  limits(): void {
    const flags = this.byte()
    this.leb()
    if (flags & 0x01) {
      this.leb()
    }
  }
}

export type WasmImport = { readonly module: string; readonly name: string; readonly kind: number }
export type WasmExport = { readonly name: string; readonly kind: number }

function readImports(cursor: Cursor): WasmImport[] {
  const imports: WasmImport[] = []
  const count = cursor.leb()
  for (let index = 0; index < count && index < 4096; index += 1) {
    const module = cursor.name()
    const name = cursor.name()
    const kind = cursor.byte()
    if (kind === 0 || kind === 4) {
      if (kind === 4) {
        cursor.byte()
      }
      cursor.leb()
    } else if (kind === 1) {
      cursor.byte()
      cursor.limits()
    } else if (kind === 2) {
      cursor.limits()
    } else if (kind === 3) {
      cursor.byte()
      cursor.byte()
    } else {
      throw new RangeError('Unknown WASM import kind')
    }
    imports.push({ module, name, kind })
  }
  return imports
}

function readExports(cursor: Cursor): WasmExport[] {
  const exports: WasmExport[] = []
  const count = cursor.leb()
  for (let index = 0; index < count && index < 4096; index += 1) {
    const name = cursor.name()
    const kind = cursor.byte()
    cursor.leb()
    exports.push({ name, kind })
  }
  return exports
}

/** The import and export tables of a module, or null when it is not WebAssembly. */
export async function readWasmTables(
  file: ExtractorFile
): Promise<{ imports: WasmImport[]; exports: WasmExport[] } | null> {
  if (!headStartsWith(file, WASM_MAGIC) || file.byteLength < 8) {
    return null
  }
  const imports: WasmImport[] = []
  const exports: WasmExport[] = []
  let offset = 8
  for (let section = 0; section < MAX_SECTIONS && offset < file.byteLength; section += 1) {
    const header = new Cursor(await readFileRange(file, offset, 11))
    const id = header.byte()
    const size = header.leb()
    const start = offset + header.offset
    if ((id === IMPORT_SECTION || id === EXPORT_SECTION) && size <= MAX_SECTION_BYTES) {
      const body = new Cursor(await readFileRange(file, start, size))
      if (id === IMPORT_SECTION) {
        imports.push(...readImports(body))
      } else {
        exports.push(...readExports(body))
      }
    }
    offset = start + size
  }
  return { imports, exports }
}

const WASI_MODULE = /^(?:wasi_snapshot_preview1|wasi_unstable|wasi:)/
const WASI_FILES = /^(?:path_\w+|fd_readdir|fd_allocate|fd_filestat_set_\w+)$/

/**
 * Risk facts from what a module imports. WASI sockets declare network egress and WASI path or
 * file-descriptor calls declare filesystem access. Other host imports are whatever the sandbox
 * hands the module, so they declare nothing on their own; every module needs the sandbox.
 */
export function wasmImportRisk(imports: readonly WasmImport[]): ArtifactRiskFacts {
  const facts: ArtifactRiskFacts = {
    network_egress: false,
    filesystem: false,
    side_effects: false,
    sandbox_required: true
  }
  for (const entry of imports) {
    if (entry.kind !== 0 || !WASI_MODULE.test(entry.module)) {
      continue
    }
    if (entry.name.startsWith('sock_') || entry.module.startsWith('wasi:sockets')) {
      facts.network_egress = true
    } else if (WASI_FILES.test(entry.name) || entry.module.startsWith('wasi:filesystem')) {
      facts.filesystem = true
    }
  }
  return facts
}

export const wasmExtractor: ArtifactExtractor = {
  id: 'wasm',
  claim: (set) =>
    set.files.filter(
      (file) => fileBaseName(file).endsWith('.wasm') && headStartsWith(file, WASM_MAGIC)
    ),
  extract: async (claimed) => {
    const operations: string[] = []
    const risks: ArtifactRiskFacts[] = []
    const blobRoles: Record<string, 'module'> = {}
    for (const file of claimed) {
      const tables = await readWasmTables(file).catch(() => null)
      if (!tables) {
        continue
      }
      blobRoles[file.logicalPath] = 'module'
      risks.push(wasmImportRisk(tables.imports))
      for (const entry of tables.exports) {
        if (
          entry.kind === 0 &&
          !entry.name.startsWith('__') &&
          operations.length < MAX_OPERATIONS
        ) {
          operations.push(entry.name)
        }
      }
    }
    const first = claimed.find((file) => blobRoles[file.logicalPath])
    if (!first) {
      return null
    }
    return {
      extractor: 'wasm',
      format: 'wasm',
      kinds: ['wasm'],
      capability: { id: 'wasm.exports', operations },
      risk: mergeArtifactRiskFacts(risks),
      blobRoles,
      name: fileBaseName(first).replace(/\.wasm$/, '')
    }
  }
}
