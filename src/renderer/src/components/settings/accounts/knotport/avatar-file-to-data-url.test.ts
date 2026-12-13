// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  AVATAR_OUTPUT_SIZE,
  AVATAR_SOURCE_MAX_BYTES,
  fileToAvatarDataUrl,
  type AvatarFileError
} from './avatar-file-to-data-url'

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function stubImageDimensions(width: number, height: number): void {
  class FakeImage {
    naturalWidth = width
    naturalHeight = height
    width = width
    height = height
    onload: (() => void) | null = null
    onerror: (() => void) | null = null
    set src(_value: string) {
      queueMicrotask(() => this.onload?.())
    }
  }
  vi.stubGlobal('Image', FakeImage)
}

describe('fileToAvatarDataUrl', () => {
  it('rejects unsupported MIME types and oversized source files', async () => {
    const gif = new File(['gif'], 'avatar.gif', { type: 'image/gif' })
    await expect(fileToAvatarDataUrl(gif)).rejects.toMatchObject({
      name: 'AvatarFileError',
      code: 'invalid_type'
    } satisfies Partial<AvatarFileError>)

    const oversized = new File(['x'], 'huge.png', { type: 'image/png' })
    Object.defineProperty(oversized, 'size', { value: AVATAR_SOURCE_MAX_BYTES + 1 })
    await expect(fileToAvatarDataUrl(oversized)).rejects.toMatchObject({
      name: 'AvatarFileError',
      code: 'file_too_large'
    } satisfies Partial<AvatarFileError>)
  })

  it('center-crops rectangular images to 256x256 and prefers webp, falling back to jpeg', async () => {
    stubImageDimensions(800, 400)
    const drawImage = vi.fn()
    const clearRect = vi.fn()
    const toDataURL = vi.fn<(mime: string) => string>((mime) =>
      mime === 'image/webp'
        ? 'data:image/webp;base64,UklGRh4AAABXRUJQVlA4'
        : 'data:image/png;base64,AA=='
    )
    const originalCreateElement = document.createElement.bind(document)
    vi.spyOn(document, 'createElement').mockImplementation(((tag: string) => {
      if (tag === 'canvas') {
        return {
          width: 0,
          height: 0,
          getContext: () => ({ clearRect, drawImage }),
          toDataURL
        } as unknown as HTMLCanvasElement
      }
      return originalCreateElement(tag as keyof HTMLElementTagNameMap)
    }) as typeof document.createElement)

    const file = new File(['png-bytes'], 'wide.png', { type: 'image/png' })
    const result = await fileToAvatarDataUrl(file)

    expect(result).toBe('data:image/webp;base64,UklGRh4AAABXRUJQVlA4')
    // 800x400 -> center square is (200, 0, 400, 400) drawn to (0, 0, 256, 256).
    expect(drawImage).toHaveBeenCalledWith(
      expect.anything(),
      200,
      0,
      400,
      400,
      0,
      0,
      AVATAR_OUTPUT_SIZE,
      AVATAR_OUTPUT_SIZE
    )

    // When canvas webp encoding is unavailable (returns png), falls back to jpeg.
    toDataURL.mockImplementation((mime: string) =>
      mime === 'image/jpeg'
        ? 'data:image/jpeg;base64,/9j/4AAQ'
        : 'data:image/png;base64,iVBORw0KGgo='
    )
    const jpegFallback = await fileToAvatarDataUrl(file)
    expect(jpegFallback).toBe('data:image/jpeg;base64,/9j/4AAQ')
  })
})
