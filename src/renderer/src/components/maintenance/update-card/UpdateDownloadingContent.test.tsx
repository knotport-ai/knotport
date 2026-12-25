// @vitest-environment happy-dom

import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { UpdateDownloadingContent } from './UpdateDownloadCardContent'

const KB = 1024
const MB = 1024 * KB

function renderDownloading(progress: {
  percent: number
  transferred?: number
  total?: number
  bytesPerSecond?: number
}): HTMLElement {
  const { container } = render(
    <UpdateDownloadingContent
      version="0.1.11"
      {...progress}
      changelog={null}
      prefersReducedMotion={false}
      mediaFailed={false}
      mediaLoaded={false}
      onMediaError={() => {}}
      onMediaLoad={() => {}}
      onCollapse={() => {}}
      showReleaseNotes
    />
  )
  const line = container.querySelector<HTMLElement>('[data-update-download-progress]')
  expect(line).not.toBeNull()
  return line!
}

describe('UpdateDownloadingContent', () => {
  afterEach(cleanup)

  it('shows the percent, size and speed under the bar in tabular figures', () => {
    const line = renderDownloading({
      percent: 13,
      transferred: 35 * MB,
      total: 266 * MB,
      bytesPerSecond: 410 * KB
    })
    expect(line.textContent).toBe('Downloading… 13% · 35 / 266 MB · 410 KB/s')
    expect(line.classList).toContain('tabular-nums')
    expect(line.previousElementSibling?.getAttribute('role')).toBe('progressbar')
  })

  it('keeps each part on one line and hides the separators from screen readers', () => {
    const line = renderDownloading({
      percent: 40,
      transferred: 106 * MB,
      total: 266 * MB,
      bytesPerSecond: 2.4 * MB
    })
    const parts = [...line.children]
    expect(parts.map((part) => part.textContent)).toEqual([
      'Downloading… 40%',
      '· 106 / 266 MB',
      '· 2.4 MB/s'
    ])
    for (const part of parts) {
      expect(part.classList).toContain('whitespace-nowrap')
    }
    const separators = line.querySelectorAll('[aria-hidden]')
    expect([...separators].map((node) => node.textContent)).toEqual(['·', '·'])
  })

  it('shows only the percent before the first byte counts arrive', () => {
    const line = renderDownloading({ percent: 0 })
    expect(line.textContent).toBe('Downloading… 0%')
    expect(line.querySelectorAll('[aria-hidden]')).toHaveLength(0)
  })

  it('drops the speed while the download is stalled', () => {
    const line = renderDownloading({
      percent: 50,
      transferred: 133 * MB,
      total: 266 * MB,
      bytesPerSecond: 0
    })
    expect(line.textContent).toBe('Downloading… 50% · 133 / 266 MB')
  })
})
