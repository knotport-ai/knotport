// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { useLayoutEffect } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetLocalImageCacheState } from '../../document-images/local-image-src-cache'
import { readLocalImagePreview } from '../../document-images/local-image-src-reader'
import type { LocalImageRuntimeContext } from '../../document-images/useLocalImageSrc'
import { MarkdownPreviewImage, MarkdownPreviewImageContext } from './MarkdownPreviewImage'

vi.mock('../../document-images/local-image-src-reader', () => ({ readLocalImagePreview: vi.fn() }))
vi.mock('@/diagnostics/crash-reporting/crash-breadcrumb-recorder', () => ({
  recordRendererCrashBreadcrumb: vi.fn()
}))

const DOCUMENT = '/work/notes/readme.md'
const FILE = { content: 'AAAA', isBinary: true, mimeType: 'image/png' } as const

const onHost = (environmentId: string): LocalImageRuntimeContext => ({
  target: { kind: 'environment', environmentId },
  worktreeId: 'worktree',
  worktreePath: '/work/notes'
})

const image = (src: string, runtimeContext?: LocalImageRuntimeContext): React.JSX.Element => (
  <MarkdownPreviewImageContext value={{ imageContext: { filePath: DOCUMENT, runtimeContext } }}>
    <MarkdownPreviewImage src={src} alt="Plan" />
  </MarkdownPreviewImageContext>
)

async function show(src: string, runtimeContext?: LocalImageRuntimeContext): Promise<() => void> {
  let unmount = (): void => {}
  await act(async () => {
    unmount = render(image(src, runtimeContext)).unmount
  })
  return unmount
}

const picture = (): HTMLImageElement => document.querySelector('img')!

/** Answers the picture's request with a file of this size. */
function arrive(width: number, height: number): void {
  Object.defineProperties(picture(), {
    naturalWidth: { configurable: true, value: width },
    naturalHeight: { configurable: true, value: height }
  })
  fireEvent.load(picture())
}

/** A read that has not come back, as on every new visit. */
const reading = (): void => {
  resetLocalImageCacheState()
  vi.mocked(readLocalImagePreview).mockReturnValue(new Promise(() => {}))
}

beforeEach(() => {
  vi.mocked(readLocalImagePreview).mockResolvedValue(FILE)
})

afterEach(() => {
  cleanup()
  resetLocalImageCacheState()
})

describe('MarkdownPreviewImage', () => {
  it('keeps the size of a file apart for each host that has one at this path', async () => {
    const close = await show('plan.png', onHost('studio'))
    expect(picture().getAttribute('src')).toMatch(/^blob:/)
    arrive(640, 320)
    expect(picture().style.width).toBe('640px')
    close()

    reading()
    const closeOther = await show('plan.png', onHost('laptop'))
    expect(picture().hasAttribute('src')).toBe(false)
    expect(picture().style.width).toBe('')
    closeOther()

    await show('plan.png', onHost('studio'))
    expect(picture().hasAttribute('src')).toBe(false)
    expect(picture().style.width).toBe('640px')
  })

  it('knows a file again by where it is, however the document writes the path', async () => {
    const close = await show('images/map.png', onHost('studio'))
    arrive(300, 150)
    close()
    reading()
    await show('./images/map.png', onHost('studio'))
    expect(picture().style.width).toBe('300px')
  })

  it('makes room for an inline picture from its own header', () => {
    const header = [137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]
    const size = [0, 0, 2, 128, 0, 0, 1, 64, 8, 6, 0, 0, 0]
    const inline = image(
      `data:image/png;base64,${btoa(String.fromCharCode(...header, ...size))}`,
      onHost('studio')
    )
    const widths: string[] = []
    // Reads the first frame, before a load event could tell the size.
    const Probe = (): null => {
      useLayoutEffect(() => void widths.push(picture().style.width), [])
      return null
    }
    render(
      <>
        {inline}
        <Probe />
      </>
    )
    expect(widths).toEqual(['640px'])
    fireEvent.error(picture())
    expect(picture().style.width).toBe('')
  })

  it('gives the room back when the file can no longer be read', async () => {
    const close = await show('gone.png', onHost('studio'))
    arrive(4000, 3000)
    close()
    resetLocalImageCacheState()
    let refuse = (): void => {}
    vi.mocked(readLocalImagePreview).mockReturnValue(
      new Promise((_resolve, reject) => {
        refuse = () => reject(new Error('missing'))
      })
    )
    await show('gone.png', onHost('studio'))
    expect(picture().style.width).toBe('4000px')
    await act(async () => refuse())
    expect(picture().style.width).toBe('')
  })
})
