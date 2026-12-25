import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { afterEach, describe, expect, it } from 'vitest'
import {
  blockmapName,
  installedBlockmapBuilder,
  parseBlockmap,
  verifyBlockmapMatchesArchive
} from './public-mac-blockmap.mjs'

const directories = []
function scratch() {
  const dir = mkdtempSync(join(tmpdir(), 'knotport-blockmap-test-'))
  directories.push(dir)
  return dir
}
afterEach(() => {
  for (const dir of directories.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

const encode = (map) => gzipSync(Buffer.from(JSON.stringify(map)))
const map = (sizes, extra = {}) => ({
  version: '2',
  files: [{ name: 'file', offset: 0, checksums: sizes.map((_, i) => `c${i}`), sizes, ...extra }]
})

describe('update blockmap', () => {
  it('sits beside the archive under the name electron-updater requests', () => {
    expect(blockmapName('Knotport-0.1.11-arm64-mac.zip')).toBe(
      'Knotport-0.1.11-arm64-mac.zip.blockmap'
    )
  })

  it('accepts a blockmap whose blocks cover the whole archive', () => {
    expect(parseBlockmap(encode(map([8192, 100])), 8292).files[0].sizes).toEqual([8192, 100])
  })

  it.each([
    ['plain bytes', Buffer.from('not gzip'), /gzip JSON/],
    ['gzip text', gzipSync(Buffer.from('nope')), /gzip JSON/],
    ['JSON null', encode(null), /layout/],
    [
      'two files',
      encode({ ...map([10]), files: [...map([5]).files, ...map([5]).files] }),
      /layout/
    ],
    ['a nonzero offset', encode(map([10], { offset: 4 })), /layout/],
    ['missing checksums', encode(map([10], { checksums: [] })), /layout/],
    ['an empty block', encode(map([10, 0])), /layout/],
    ['short coverage', encode(map([9])), /does not describe/],
    ['long coverage', encode(map([11])), /does not describe/]
  ])('rejects %s', (_, bytes, error) => {
    expect(() => parseBlockmap(bytes, 10)).toThrow(error)
  })

  it('matches the archive it was built from and refuses a blockmap from another build', async () => {
    const dir = scratch()
    const archive = join(dir, 'Knotport-0.1.11-arm64-mac.zip')
    const blockmap = join(dir, blockmapName('Knotport-0.1.11-arm64-mac.zip'))
    const bytes = Buffer.alloc(96 * 1024)
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = (i * 2654435761) >>> 24
    }
    writeFileSync(archive, bytes)
    await installedBlockmapBuilder()(archive, 'gzip', blockmap)
    const verified = await verifyBlockmapMatchesArchive(archive, blockmap, bytes.length)
    expect(verified.files[0].sizes.reduce((sum, size) => sum + size, 0)).toBe(bytes.length)

    bytes[bytes.length - 1] ^= 0xff
    writeFileSync(archive, bytes)
    await expect(verifyBlockmapMatchesArchive(archive, blockmap, bytes.length)).rejects.toThrow(
      /does not match the update archive/
    )
  })

  it('is written by the mac ZIP target as a separate file with no embedded size', async () => {
    // The mac ZIP target calls createBlockmap; latest-mac.yml then omits blockMapSize by design.
    const require = createRequire(import.meta.url)
    const builder = createRequire(require.resolve('electron-builder/package.json'))
    const lib = createRequire(builder.resolve('app-builder-lib/package.json'))
    const { createBlockmap } = lib('./out/targets/differentialUpdateInfoBuilder')
    const dir = scratch()
    const archive = join(dir, 'Knotport-0.1.11-arm64-mac.zip')
    writeFileSync(archive, 'synthetic archive')
    const emitted = []
    const packager = {
      info: { emitArtifactBuildCompleted: async (event) => emitted.push(event) }
    }
    const info = await createBlockmap(archive, {}, packager, 'Knotport-0.1.11-arm64-mac.zip')
    expect(info.blockMapSize).toBeUndefined()
    expect(emitted.map((event) => event.file)).toEqual([`${archive}.blockmap`])
    expect(emitted[0].safeArtifactName).toBe('Knotport-0.1.11-arm64-mac.zip.blockmap')
    expect(parseBlockmap(readFileSync(`${archive}.blockmap`), 17).version).toBe('2')
  })
})
