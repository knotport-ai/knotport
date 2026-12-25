import { describe, expect, it } from 'vitest'
import type { UpdateStatus } from '../../shared/updater/update-status-types'
import { statusesEqual } from './releases/updater-fallback'
import { downloadProgress } from './updater-download-progress'

describe('downloadProgress', () => {
  it('passes a whole percent, byte counts and speed through', () => {
    expect(
      downloadProgress({
        percent: 13.14,
        transferred: 36_700_160,
        total: 279_310_874,
        bytesPerSecond: 419_840
      })
    ).toEqual({
      percent: 13,
      transferred: 36_700_160,
      total: 279_310_874,
      bytesPerSecond: 419_840
    })
  })

  it('rounds fractional values', () => {
    expect(
      downloadProgress({ percent: 49.6, transferred: 10.6, total: 20.2, bytesPerSecond: 0.4 })
    ).toEqual({ percent: 50, transferred: 11, total: 20, bytesPerSecond: 0 })
  })

  it('leaves out values that are missing, negative or not finite', () => {
    expect(
      downloadProgress({
        percent: 0,
        transferred: -1,
        total: Number.POSITIVE_INFINITY,
        bytesPerSecond: 'x'
      })
    ).toEqual({ percent: 0 })
    expect(downloadProgress({ percent: 1, transferred: 5, total: Number.NaN })).toEqual({
      percent: 1,
      transferred: 5
    })
  })
})

type Downloading = Extract<UpdateStatus, { state: 'downloading' }>

describe('statusesEqual for downloads', () => {
  const base: Downloading = {
    state: 'downloading',
    version: '0.1.11',
    percent: 13,
    transferred: 35,
    total: 266,
    bytesPerSecond: 4
  }
  const changes: [string, Partial<Downloading>][] = [
    ['transferred', { transferred: 36 }],
    ['total', { total: 267 }],
    ['speed', { bytesPerSecond: 5 }],
    ['percent', { percent: 14 }]
  ]

  it('treats a repeated progress event as unchanged', () => {
    expect(statusesEqual(base, { ...base })).toBe(true)
  })

  it.each(changes)('publishes a change in %s within the same percent step', (_name, change) => {
    expect(statusesEqual(base, { ...base, ...change })).toBe(false)
  })
})
