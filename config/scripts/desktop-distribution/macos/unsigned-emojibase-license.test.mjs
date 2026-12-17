import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { expect, it } from 'vitest'
import { buildRecipe } from './contributor-unsigned.mjs'
import license from './unsigned-emojibase-license.cjs'

const root = resolve(import.meta.dirname, '../../../..')
const file = 'resources/licenses/emojibase-data/LICENSE'

it('requires the unmodified locked emojibase-data notice at the unpacked app path', () => {
  expect(buildRecipe('darwin', 'arm64').required.app).toContainEqual({ source: file, file })
  const installed = join(root, 'node_modules/emojibase-data')
  expect(JSON.parse(readFileSync(join(installed, 'package.json'), 'utf8')).version).toBe('17.0.0')
  expect(readFileSync(join(root, file))).toEqual(readFileSync(join(installed, 'LICENSE')))
  license.verify(root)
})

it('rejects missing or truncated notices', () => {
  const scratch = mkdtempSync(join(tmpdir(), 'emojibase-license-'))
  try {
    expect(() => license.verify(scratch)).toThrow(/Missing or non-regular/)
    const path = join(scratch, file)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, readFileSync(join(root, file)).subarray(1))
    expect(() => license.verify(scratch)).toThrow(/checksum/)
  } finally {
    rmSync(scratch, { recursive: true })
  }
})
