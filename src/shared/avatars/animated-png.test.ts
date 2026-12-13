// The animated PNG must be one a decoder plays: valid chunks, frame controls in one unbroken sequence,
// and each frame's data exactly its still's pixels.
import { crc32, deflateSync, inflateSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { animatedPng } from './animated-png'

function pngChunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body))
  return Buffer.concat([length, body, crc])
}

/** A 2x2 RGBA PNG whose every pixel is `shade`, with its rows (filter byte first) as stored. */
function still(shade: number, size = 2): { png: Uint8Array; rows: Buffer } {
  const row = Buffer.from([0, ...Array.from({ length: size * 4 }, () => shade)])
  const rows = Buffer.concat(Array.from({ length: size }, () => row))
  const header = Buffer.alloc(13)
  header.writeUInt32BE(size, 0)
  header.writeUInt32BE(size, 4)
  header.set([8, 6, 0, 0, 0], 8)
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', header),
    pngChunk('IDAT', deflateSync(rows)),
    pngChunk('IEND', Buffer.alloc(0))
  ])
  return { png: new Uint8Array(png), rows }
}

function chunksOf(png: Uint8Array): { type: string; data: Buffer; crcOk: boolean }[] {
  const bytes = Buffer.from(png)
  const chunks: { type: string; data: Buffer; crcOk: boolean }[] = []
  for (let offset = 8; offset < bytes.length;) {
    const length = bytes.readUInt32BE(offset)
    const type = bytes.toString('latin1', offset + 4, offset + 8)
    const data = bytes.subarray(offset + 8, offset + 8 + length)
    const crcOk =
      bytes.readUInt32BE(offset + 8 + length) ===
      crc32(bytes.subarray(offset + 4, offset + 8 + length))
    chunks.push({ type, data, crcOk })
    offset += 12 + length
  }
  return chunks
}

describe('animatedPng', () => {
  it('plays every still in order, forever, each for one frame time', () => {
    const stills = [still(10), still(120), still(250)]
    const chunks = chunksOf(
      animatedPng(
        stills.map((each) => each.png),
        12
      )
    )

    expect(chunks.every((each) => each.crcOk)).toBe(true)
    expect(chunks.map((each) => each.type)).toEqual([
      'IHDR',
      'acTL',
      'fcTL',
      'IDAT',
      'fcTL',
      'fdAT',
      'fcTL',
      'fdAT',
      'IEND'
    ])
    const control = chunks.find((each) => each.type === 'acTL')!.data
    expect([control.readUInt32BE(0), control.readUInt32BE(4)]).toEqual([3, 0])

    const sequence = chunks
      .filter((each) => each.type === 'fcTL' || each.type === 'fdAT')
      .map((each) => each.data.readUInt32BE(0))
    expect(sequence).toEqual([0, 1, 2, 3, 4])
    for (const frame of chunks.filter((each) => each.type === 'fcTL')) {
      // Size 2x2 at the origin, 1/12 s, no dispose, drawn over nothing.
      expect([frame.data.readUInt32BE(4), frame.data.readUInt32BE(8)]).toEqual([2, 2])
      expect([frame.data.readUInt32BE(12), frame.data.readUInt32BE(16)]).toEqual([0, 0])
      expect([frame.data.readUInt16BE(20), frame.data.readUInt16BE(22)]).toEqual([1, 12])
      expect([frame.data[24], frame.data[25]]).toEqual([0, 0])
    }

    const frameData = [
      chunks.find((each) => each.type === 'IDAT')!.data,
      ...chunks.filter((each) => each.type === 'fdAT').map((each) => each.data.subarray(4))
    ]
    expect(frameData.map((data) => inflateSync(data))).toEqual(stills.map((each) => each.rows))
  })

  it('refuses stills of another size than the first', () => {
    expect(() => animatedPng([still(10).png, still(10, 3).png], 12)).toThrow()
  })
})
