// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { knownNaturalSize } from './natural-image-size'
import { SizedImage } from './sized-image'

afterEach(cleanup)

const picture = (): HTMLImageElement => screen.getByRole('img')

/** Answers the picture's request with a file of this size. */
function arrive(width: number, height: number): void {
  Object.defineProperties(picture(), {
    naturalWidth: { configurable: true, value: width },
    naturalHeight: { configurable: true, value: height }
  })
  fireEvent.load(picture())
}

function dataUrl(mime: string, bytes: readonly number[]): string {
  return `data:${mime};base64,${btoa(String.fromCharCode(...bytes))}`
}

const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10]
const PNG_HEADER_LENGTH_AND_NAME = [0, 0, 0, 13, 73, 72, 68, 82]
const twoBytes = (value: number): number[] => [value >> 8, value & 255]
const fourBytes = (value: number): number[] => [0, 0, ...twoBytes(value)]
const png = (width: number, height: number): string =>
  dataUrl('image/png', [
    ...PNG_SIGNATURE,
    ...PNG_HEADER_LENGTH_AND_NAME,
    ...fourBytes(width),
    ...fourBytes(height),
    8,
    6,
    0,
    0,
    0
  ])

const EXIF = [0xff, 0xe1, 0, 8, 0x45, 0x78, 0x69, 0x66, 0, 0]
const jpeg = (width: number, height: number, metadata: readonly number[] = []): string =>
  dataUrl('image/jpeg', [
    0xff,
    0xd8,
    ...metadata,
    0xff,
    0xc0,
    0,
    11,
    8,
    ...twoBytes(height),
    ...twoBytes(width),
    1,
    1,
    0x11,
    0
  ])

describe('SizedImage', () => {
  it('reads the size of a data: URL, so the picture has it in its first frame', () => {
    render(<SizedImage src={png(640, 320)} alt="Chart" maxHeight={160} />)
    expect(picture().style.width).toBe('320px')
    expect(picture().style.height).toBe('auto')
    expect(picture().style.aspectRatio).toBe('2 / 1')
  })

  it('leaves a photo that a camera may have turned to its load event', () => {
    expect(knownNaturalSize(jpeg(400, 300))).toEqual({ width: 400, height: 300 })
    expect(knownNaturalSize(jpeg(400, 300, EXIF))).toBeNull()
  })

  it('remembers a size under a name that outlives the URL', () => {
    const first = render(<SizedImage src="blob:one" sizeKey="notes.md:chart.png" alt="Chart" />)
    expect(picture().style.width).toBe('')
    arrive(200, 100)
    expect(picture().style.width).toBe('200px')
    first.unmount()
    // The file is read again, so there is no URL yet.
    render(<SizedImage src={undefined} sizeKey="notes.md:chart.png" alt="Chart" />)
    expect(document.querySelector('img')?.style.width).toBe('200px')
  })

  it('keeps the width a document gives and adds only the shape', () => {
    render(<SizedImage src={png(640, 320)} alt="Chart" width={300} />)
    expect(picture().getAttribute('width')).toBe('300')
    expect(picture().style.width).toBe('')
    expect(picture().style.aspectRatio).toBe('2 / 1')
  })

  it('holds a little room only until the picture arrives or fails', () => {
    const onError = vi.fn()
    render(<SizedImage src="/wide.png" alt="Chart" pendingHeight={96} onError={onError} />)
    expect(picture().style.minHeight).toBe('96px')
    fireEvent.error(picture())
    expect(onError).toHaveBeenCalledOnce()
    expect(picture().style.minHeight).toBe('')
  })

  it('gives the room of a remembered size back when the picture fails', () => {
    const first = render(<SizedImage src="/plan.png" alt="Plan" maxHeight={160} />)
    arrive(640, 320)
    first.unmount()
    render(<SizedImage src="/plan.png" alt="Plan" maxHeight={160} pendingHeight={96} />)
    expect(picture().style.width).toBe('320px')
    fireEvent.error(picture())
    expect(picture().style.cssText).toBe('')
  })

  it('gives the room of a readable header back when the rest of the file is broken', () => {
    render(<SizedImage src={png(4000, 3000)} alt="Chart" />)
    expect(picture().style.width).toBe('4000px')
    fireEvent.error(picture())
    expect(picture().style.cssText).toBe('')
  })

  it('makes room again when a failed picture is read anew', () => {
    const { rerender } = render(<SizedImage src="blob:a" sizeKey="map.png" alt="Map" />)
    arrive(200, 100)
    rerender(<SizedImage src="blob:b" sizeKey="map.png" alt="Map" />)
    fireEvent.error(picture())
    expect(picture().style.cssText).toBe('')
    rerender(<SizedImage src="blob:c" sizeKey="map.png" alt="Map" />)
    expect(picture().style.width).toBe('200px')
  })
})
