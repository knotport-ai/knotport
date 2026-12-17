import { expect, it } from 'vitest'
import { parseDarwinUsedBytes } from './telemetry-memory'

const output = `Mach Virtual Memory Statistics: (page size of 16384 bytes)
Pages free: 1.
Pages wired down: 12.
Pages purgeable: 10.
File-backed pages: 39.
Anonymous pages: 50.
Pages stored in compressor: 42.
Pages occupied by compressor: 8.`

it('matches app + wired + physical compressor usage without reclaimable pages', () => {
  expect(parseDarwinUsedBytes(output, 100 * 16384)).toBe(60 * 16384)
  expect(parseDarwinUsedBytes(output.replace('50.', '1.'), 100 * 16384)).toBe(20 * 16384)
  expect(parseDarwinUsedBytes(output, 4096)).toBe(4096)
})

it('reports unknown memory for partial vm_stat output', () => {
  expect(parseDarwinUsedBytes(output.split('Pages occupied')[0], 4096)).toBeNull()
  expect(parseDarwinUsedBytes('', 4096)).toBeNull()
})
