import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { isSwapElevated, volumeSpace } from '../../shared/diagnostics/resource-health'
import { parseDarwinSwapUsage, readVolumeSpace } from './resource-health'

const GIB = 1024 ** 3

it('parses decimal swap amounts and encrypted sysctl output', () => {
  expect(
    parseDarwinSwapUsage('total = 20.00G  used = 16896.00M  free = 3584.00M (encrypted)', 64 * GIB)
  ).toEqual({ totalBytes: 20 * GIB, usedBytes: 16.5 * GIB, elevated: true })
  expect(parseDarwinSwapUsage('total = 0.00M used = 0.00M free = 0.00M', GIB)?.usedBytes).toBe(0)
  expect(parseDarwinSwapUsage('total = 1T used = 2K', GIB)?.usedBytes).toBe(2048)
  for (const invalid of [
    'failed',
    'total = 2M used = 3M',
    'total = 2M used = -1M',
    'total = 2M used = 1'
  ]) {
    expect(parseDarwinSwapUsage(invalid, GIB)).toBeUndefined()
  }
})

it('warns only above either swap limit or below the physical volume floor', async () => {
  expect(isSwapElevated(16 * GIB, 32 * GIB)).toBe(false)
  expect(isSwapElevated(9 * GIB, 16 * GIB)).toBe(true)
  expect(isSwapElevated(17 * GIB, 0)).toBe(true)
  expect(volumeSpace(GIB, 25, 500)?.low).toBe(false)
  expect(volumeSpace(GIB, 24, 500)).toEqual({
    availableBytes: 24 * GIB,
    totalBytes: 500 * GIB,
    low: true
  })
  expect(volumeSpace(0, 24, 500)).toBeUndefined()
  expect(await readVolumeSpace(join(tmpdir(), 'not-a-volume', 'missing'))).toBeUndefined()
})
