// Deterministic 640x480 PNG dataUrl builder for the Track B long-chat benchmark fixture.
const BENCH_IMAGE_WIDTH = 640
const BENCH_IMAGE_HEIGHT = 480
export const BENCH_IMAGE_RAW_BYTES = 210_000
export const BENCH_IMAGE_DIMENSIONS = { width: BENCH_IMAGE_WIDTH, height: BENCH_IMAGE_HEIGHT }

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let i = 0; i < 256; i += 1) {
    let c = i
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }
    table[i] = c >>> 0
  }
  return table
})()

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff
  for (let i = 0; i < bytes.length; i += 1) {
    c = CRC32_TABLE[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8)
  }
  return (c ^ 0xffffffff) >>> 0
}

function adler32(bytes: Uint8Array): number {
  let a = 1
  let b = 0
  for (let i = 0; i < bytes.length; i += 1) {
    a = (a + bytes[i]!) % 65521
    b = (b + a) % 65521
  }
  return ((b << 16) | a) >>> 0
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const chunk = new Uint8Array(12 + data.length)
  const view = new DataView(chunk.buffer)
  view.setUint32(0, data.length, false)
  for (let i = 0; i < 4; i += 1) {
    chunk[4 + i] = type.charCodeAt(i)
  }
  chunk.set(data, 8)
  view.setUint32(8 + data.length, crc32(chunk.subarray(4, 8 + data.length)), false)
  return chunk
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  const step = 0x8000
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, Math.min(i + step, bytes.length)))
  }
  return btoa(binary)
}

const BASE_PNG_CORE = (() => {
  const stride = 1 + BENCH_IMAGE_WIDTH / 8
  const raw = new Uint8Array(stride * BENCH_IMAGE_HEIGHT)
  for (let y = 0; y < BENCH_IMAGE_HEIGHT; y += 1) {
    const rowStart = y * stride
    raw[rowStart] = 0
    for (let x = 0; x < BENCH_IMAGE_WIDTH / 8; x += 1) {
      raw[rowStart + 1 + x] = ((x + y) & 1) === 0 ? 0xcc : 0x33
    }
  }
  const zlib = new Uint8Array(2 + 5 + raw.length + 4)
  zlib[0] = 0x78
  zlib[1] = 0x01
  zlib[2] = 0x01
  zlib[3] = raw.length & 0xff
  zlib[4] = (raw.length >>> 8) & 0xff
  zlib[5] = ~raw.length & 0xff
  zlib[6] = (~raw.length >>> 8) & 0xff
  zlib.set(raw, 7)
  new DataView(zlib.buffer).setUint32(7 + raw.length, adler32(raw), false)
  const ihdr = new Uint8Array(13)
  const ihdrView = new DataView(ihdr.buffer)
  ihdrView.setUint32(0, BENCH_IMAGE_WIDTH, false)
  ihdrView.setUint32(4, BENCH_IMAGE_HEIGHT, false)
  ihdr[8] = 1
  ihdr[9] = 0
  return {
    sig: new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
    ihdr: pngChunk('IHDR', ihdr),
    idat: pngChunk('IDAT', zlib),
    iend: pngChunk('IEND', new Uint8Array(0))
  }
})()

export function buildUniqueBenchPngDataUrl(chatIndex: number, seq: number): string {
  const padSize = Math.max(
    1024,
    BENCH_IMAGE_RAW_BYTES -
      (BASE_PNG_CORE.sig.length +
        BASE_PNG_CORE.ihdr.length +
        BASE_PNG_CORE.idat.length +
        BASE_PNG_CORE.iend.length +
        12)
  )
  const textPayload = new Uint8Array(padSize)
  const header = `Bench\0c${chatIndex}-m${seq}-`
  for (let i = 0; i < header.length; i += 1) {
    textPayload[i] = header.charCodeAt(i)
  }
  let state = ((chatIndex + 1) * 2654435761 + seq * 40503) >>> 0
  for (let i = header.length; i < padSize; i += 1) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    textPayload[i] = 65 + (state % 26)
  }
  const textChunk = pngChunk('tEXt', textPayload)
  const total =
    BASE_PNG_CORE.sig.length +
    BASE_PNG_CORE.ihdr.length +
    textChunk.length +
    BASE_PNG_CORE.idat.length +
    BASE_PNG_CORE.iend.length
  const out = new Uint8Array(total)
  let offset = 0
  for (const part of [
    BASE_PNG_CORE.sig,
    BASE_PNG_CORE.ihdr,
    textChunk,
    BASE_PNG_CORE.idat,
    BASE_PNG_CORE.iend
  ]) {
    out.set(part, offset)
    offset += part.length
  }
  return `data:image/png;base64,${bytesToBase64(out)}`
}
