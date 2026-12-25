import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { Translate } from '@/i18n/use-translate'
import {
  formatDownloadedSize,
  formatDownloadSpeed,
  updateDownloadProgressParts
} from './update-download-progress'

const KB = 1024
const MB = 1024 * KB

// Interpolates the fallback copy, so the tests read the English strings without a catalog.
const t: Translate = (_key, fallback, values) =>
  fallback.replace(/\{\{(\w+)\}\}/g, (_match, name: string) => String(values?.[name]))

describe('formatDownloadedSize', () => {
  it.each([
    [35 * MB, 266 * MB, '35 / 266 MB'],
    [0, 266 * MB, '0 / 266 MB'],
    [1.25 * MB, 5 * MB, '1.3 / 5.0 MB'],
    [120 * KB, 500 * KB, '120 / 500 KB'],
    [1 * KB, 5 * KB, '1.0 / 5.0 KB'],
    [990 * KB, 1000 * KB, '1.0 / 1.0 MB']
  ])('shows %d of %d bytes as %s', (transferred, total, expected) => {
    expect(formatDownloadedSize(transferred, total, t, 'en')).toBe(expected)
  })

  it('keeps the downloaded size within the total', () => {
    expect(formatDownloadedSize(300 * MB, 266 * MB, t, 'en')).toBe('266 / 266 MB')
    expect(formatDownloadedSize(-5, 266 * MB, t, 'en')).toBe('0 / 266 MB')
    expect(formatDownloadedSize(undefined, 266 * MB, t, 'en')).toBe('0 / 266 MB')
  })

  it.each([0, -1, Number.NaN, Number.POSITIVE_INFINITY, undefined])(
    'leaves the size out while the total is %s',
    (total) => {
      expect(formatDownloadedSize(35 * MB, total, t, 'en')).toBeNull()
    }
  )

  it('groups digits and decimals for the UI locale', () => {
    expect(formatDownloadedSize(1.25 * MB, 5 * MB, t, 'de')).toBe('1,3 / 5,0 MB')
    expect(formatDownloadedSize(35 * MB, 2500 * MB, t, 'en')).toBe('35 / 2,500 MB')
  })
})

describe('formatDownloadSpeed', () => {
  it.each([
    [410 * KB, '410 KB/s'],
    [5 * KB, '5.0 KB/s'],
    [999 * KB, '999 KB/s'],
    [1000 * KB, '1.0 MB/s'],
    [1.5 * MB, '1.5 MB/s'],
    [150 * MB, '150 MB/s']
  ])('shows %d bytes per second as %s', (bytesPerSecond, expected) => {
    expect(formatDownloadSpeed(bytesPerSecond, t, 'en')).toBe(expected)
  })

  it.each([0, -200, Number.NaN, undefined])('leaves the speed out at %s', (bytesPerSecond) => {
    expect(formatDownloadSpeed(bytesPerSecond, t, 'en')).toBeNull()
  })
})

describe('updateDownloadProgressParts', () => {
  it('lists percent, size and speed', () => {
    expect(
      updateDownloadProgressParts(
        { percent: 13.4, transferred: 35 * MB, total: 266 * MB, bytesPerSecond: 410 * KB },
        t,
        'en'
      )
    ).toEqual(['Downloading… 13%', '35 / 266 MB', '410 KB/s'])
  })

  it('shows only the percent when electron-updater sends no byte counts', () => {
    expect(updateDownloadProgressParts({ percent: 13 }, t, 'en')).toEqual(['Downloading… 13%'])
  })

  it('drops a stalled speed but keeps the size', () => {
    expect(
      updateDownloadProgressParts(
        { percent: 50, transferred: 133 * MB, total: 266 * MB, bytesPerSecond: 0 },
        t,
        'en'
      )
    ).toEqual(['Downloading… 50%', '133 / 266 MB'])
  })

  it('keeps the percent between 0 and 100', () => {
    expect(updateDownloadProgressParts({ percent: 120 }, t, 'en')).toEqual(['Downloading… 100%'])
    expect(updateDownloadProgressParts({ percent: -3 }, t, 'en')).toEqual(['Downloading… 0%'])
  })
})

describe('update download catalogs', () => {
  const directory = join(import.meta.dirname, '../../../i18n/locales')
  const catalogs = readdirSync(directory).filter((name) => name.endsWith('.json'))

  it.each(catalogs)('%s carries every progress label with a typographic ellipsis', (name) => {
    const card = JSON.parse(readFileSync(join(directory, name), 'utf8')).auto.components.UpdateCard
    expect(card.downloadingPercent).toContain('…')
    expect(card.downloadingPercent).not.toContain('...')
    expect(card.downloadingPercent).toContain('{{percent}}')
    for (const key of ['downloadedKilobytes', 'downloadedMegabytes']) {
      expect(card[key]).toMatch(/\{\{transferred\}\}.*\{\{total\}\}/)
    }
    for (const key of ['speedKilobytes', 'speedMegabytes']) {
      expect(card[key]).toContain('{{speed}}')
    }
  })
})
