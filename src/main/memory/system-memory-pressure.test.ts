import { describe, expect, it } from 'vitest'
import { readSystemMemoryLevel } from './system-memory-pressure'

const MIB = 1024

describe('readSystemMemoryLevel', () => {
  // Each platform's available-physical field, in KiB as Electron reports it, against its thresholds.
  it.each([
    ['win32', { free: 300 * MIB, available: 9_000 * MIB }, 'critical'],
    ['win32', { free: 700 * MIB }, 'moderate'],
    ['win32', { free: 2_000 * MIB }, 'none'],
    ['linux', { free: 100 * MIB, available: 2_000 * MIB }, 'none'],
    ['linux', { free: 9_000 * MIB, available: 300 * MIB }, 'critical'],
    ['darwin', { free: 300 * MIB, fileBacked: 400 * MIB }, 'critical'],
    ['darwin', { free: 300 * MIB, fileBacked: 600 * MIB }, 'moderate'],
    ['darwin', { free: 300 * MIB }, 'none'],
    ['freebsd', { free: 0 }, 'none']
  ] as const)('%s %j reads %s', (platform, info, level) => {
    expect(readSystemMemoryLevel(platform, () => info)).toBe(level)
  })

  it('never reports pressure when the reading fails', () => {
    expect(
      readSystemMemoryLevel('win32', () => {
        throw new Error('unavailable')
      })
    ).toBe('none')
  })

  it('honors KNOTPORT_E2E_SYSTEM_MEMORY_LEVEL only when KNOTPORT_E2E_HEADLESS is 1', () => {
    const prevHeadless = process.env.KNOTPORT_E2E_HEADLESS
    const prevLevel = process.env.KNOTPORT_E2E_SYSTEM_MEMORY_LEVEL
    try {
      process.env.KNOTPORT_E2E_HEADLESS = '0'
      process.env.KNOTPORT_E2E_SYSTEM_MEMORY_LEVEL = 'critical'
      expect(readSystemMemoryLevel('darwin', () => ({ free: 4_000 * MIB, fileBacked: 0 }))).toBe(
        'none'
      )

      process.env.KNOTPORT_E2E_HEADLESS = '1'
      process.env.KNOTPORT_E2E_SYSTEM_MEMORY_LEVEL = 'moderate'
      expect(readSystemMemoryLevel('darwin', () => ({ free: 4_000 * MIB, fileBacked: 0 }))).toBe(
        'moderate'
      )

      process.env.KNOTPORT_E2E_SYSTEM_MEMORY_LEVEL = 'critical'
      expect(readSystemMemoryLevel('darwin', () => ({ free: 4_000 * MIB, fileBacked: 0 }))).toBe(
        'critical'
      )
    } finally {
      if (prevHeadless === undefined) {
        delete process.env.KNOTPORT_E2E_HEADLESS
      } else {
        process.env.KNOTPORT_E2E_HEADLESS = prevHeadless
      }
      if (prevLevel === undefined) {
        delete process.env.KNOTPORT_E2E_SYSTEM_MEMORY_LEVEL
      } else {
        process.env.KNOTPORT_E2E_SYSTEM_MEMORY_LEVEL = prevLevel
      }
    }
  })
})
