// Joins PNG stills of one size into an animated PNG that loops forever, so a moving face plays as an
// image the browser animates by itself, with no style or layout work per frame.

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n += 1) {
    let c = n
    for (let bit = 0; bit < 8; bit += 1) {
      c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1
    }
    table[n] = c >>> 0
  }
  return table
})()

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff
  for (const byte of bytes) {
    crc = CRC_TABLE[(crc ^ byte) & 0xff]! ^ (crc >>> 8)
  }
  return (crc ^ 0xffffffff) >>> 0
}

type Chunk = { type: string; data: Uint8Array }

function chunksOf(png: Uint8Array): Chunk[] {
  if (SIGNATURE.some((value, index) => png[index] !== value)) {
    throw new Error('Not a PNG.')
  }
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength)
  const chunks: Chunk[] = []
  for (let offset = 8; offset + 12 <= png.length;) {
    const length = view.getUint32(offset)
    const type = String.fromCharCode(...png.subarray(offset + 4, offset + 8))
    chunks.push({ type, data: png.subarray(offset + 8, offset + 8 + length) })
    offset += 12 + length
  }
  return chunks
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length)
  const view = new DataView(out.buffer)
  view.setUint32(0, data.length)
  out.set(
    Array.from(type, (letter) => letter.charCodeAt(0)),
    4
  )
  out.set(data, 8)
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)))
  return out
}

function fields(size: number, write: (view: DataView) => void): Uint8Array {
  const data = new Uint8Array(size)
  write(new DataView(data.buffer))
  return data
}

/** The stills, each a whole PNG of the same size and format, as one animated PNG showing each for
 *  1/`framesPerSecond` of a second, looping forever. */
export function animatedPng(
  stills: readonly Uint8Array[],
  framesPerSecond: number
): Uint8Array<ArrayBuffer> {
  const frames = stills.map(chunksOf)
  const header = frames[0]?.find((each) => each.type === 'IHDR')
  if (!header) {
    throw new Error('No stills to animate.')
  }
  const width = new DataView(header.data.buffer, header.data.byteOffset).getUint32(0)
  const height = new DataView(header.data.buffer, header.data.byteOffset).getUint32(4)
  const parts: Uint8Array[] = [
    Uint8Array.from(SIGNATURE),
    chunk('IHDR', header.data),
    chunk(
      'acTL',
      fields(8, (view) => view.setUint32(0, frames.length))
    )
  ]
  // Frame controls and later frames' data share one sequence, in file order.
  let sequence = 0
  frames.forEach((still, index) => {
    const own = still.find((each) => each.type === 'IHDR')
    if (!own || own.data.some((byte, at) => byte !== header.data[at])) {
      throw new Error('Every still must have the size and format of the first.')
    }
    parts.push(
      chunk(
        'fcTL',
        fields(26, (view) => {
          view.setUint32(0, sequence++)
          view.setUint32(4, width)
          view.setUint32(8, height)
          view.setUint16(20, 1)
          view.setUint16(22, framesPerSecond)
        })
      )
    )
    for (const { data } of still.filter((each) => each.type === 'IDAT')) {
      if (index === 0) {
        parts.push(chunk('IDAT', data))
      } else {
        const frameData = new Uint8Array(4 + data.length)
        new DataView(frameData.buffer).setUint32(0, sequence++)
        frameData.set(data, 4)
        parts.push(chunk('fdAT', frameData))
      }
    }
  })
  parts.push(chunk('IEND', new Uint8Array(0)))
  const out = new Uint8Array(parts.reduce((total, part) => total + part.length, 0))
  let offset = 0
  for (const part of parts) {
    out.set(part, offset)
    offset += part.length
  }
  return out
}
