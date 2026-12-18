#!/usr/bin/env node
// Builds every full-colour app icon from resources/icon-source/knotport-icon.png and knotport-icon-night.png (macOS: sips, iconutil, cwebp).
// macOS files use Apple's 824/1024 tile with a rounded-square mask; Windows and Linux keep the full square.
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { deflateSync, inflateSync } from 'node:zlib'

const repoRoot = path.resolve(import.meta.dirname, '../..')
const outRoot = process.argv[2] ? path.resolve(process.argv[2]) : repoRoot
const daySource = path.join(repoRoot, 'resources/icon-source/knotport-icon.png')
const nightSource = path.join(repoRoot, 'resources/icon-source/knotport-icon-night.png')
const work = mkdtempSync(path.join(tmpdir(), 'knotport-icons-'))

// Apple's grid, matching src/main/window/desktop-integration/mac-app-icon-template.ts: an 824px
// continuous-corner tile on a 1024px canvas with a soft drop shadow.
const CANVAS = 1024
const TILE_INSET = 100
const MAC_TILE = CANVAS - 2 * TILE_INSET
const CORNER_EXTENT = (MAC_TILE * 216) / 824
const CORNER_EXPONENT = 2.4
const SHADOW_OFFSET_Y = 8
const SHADOW_SIGMA = 16
const SHADOW_OPACITY = 0.25

function run(file, args) {
  execFileSync(file, args, { stdio: 'ignore' })
}

function resizePng(source, size, target) {
  run('sips', ['-s', 'format', 'png', '-z', String(size), String(size), source, '--out', target])
  const png = readFileSync(target)
  const removed = new Set(['eXIf', 'iTXt', 'tEXt', 'zTXt'])
  const kept = [png.subarray(0, 8)]
  let stripped = false
  for (let offset = 8; offset < png.length;) {
    const end = offset + 12 + png.readUInt32BE(offset)
    const type = png.toString('latin1', offset + 4, offset + 8)
    if (removed.has(type)) {
      stripped = true
    } else {
      kept.push(png.subarray(offset, end))
    }
    offset = end
  }
  if (stripped) {
    writeFileSync(target, Buffer.concat(kept))
  }
}

function resized(sourcePath, size) {
  const tag = path.basename(sourcePath, path.extname(sourcePath))
  const file = path.join(work, `${tag}-square-${size}.png`)
  resizePng(sourcePath, size, file)
  return file
}

function crc32(buffer) {
  let crc = ~0
  for (const byte of buffer) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit++) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1))
    }
  }
  return ~crc >>> 0
}

function chunk(type, data) {
  const head = Buffer.alloc(8)
  head.writeUInt32BE(data.length, 0)
  head.write(type, 4, 'latin1')
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0)
  return Buffer.concat([head, data, crc])
}

/** Decodes an 8-bit, non-interlaced RGB or RGBA PNG (what sips writes) into RGBA pixels. */
function decodePng(file) {
  const bytes = readFileSync(file)
  let offset = 8
  let width = 0
  let height = 0
  let channels = 0
  const idat = []
  while (offset < bytes.length) {
    const length = bytes.readUInt32BE(offset)
    const type = bytes.toString('latin1', offset + 4, offset + 8)
    const data = bytes.subarray(offset + 8, offset + 8 + length)
    if (type === 'IHDR') {
      width = data.readUInt32BE(0)
      height = data.readUInt32BE(4)
      const colorType = data[9]
      if (data[8] !== 8 || data[12] !== 0 || (colorType !== 2 && colorType !== 6)) {
        throw new Error(`${file}: expected an 8-bit RGB or RGBA PNG`)
      }
      channels = colorType === 6 ? 4 : 3
    } else if (type === 'IDAT') {
      idat.push(data)
    }
    offset += 12 + length
  }
  const raw = inflateSync(Buffer.concat(idat))
  const stride = width * channels
  const rows = Buffer.alloc(height * stride)
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1))
    for (let x = 0; x < stride; x++) {
      const left = x >= channels ? rows[y * stride + x - channels] : 0
      const up = y > 0 ? rows[(y - 1) * stride + x] : 0
      const upLeft = y > 0 && x >= channels ? rows[(y - 1) * stride + x - channels] : 0
      rows[y * stride + x] = (line[x] + predictor(filter, left, up, upLeft)) & 0xff
    }
  }
  const rgba = Buffer.alloc(width * height * 4)
  for (let i = 0; i < width * height; i++) {
    rgba[i * 4] = rows[i * channels]
    rgba[i * 4 + 1] = rows[i * channels + 1]
    rgba[i * 4 + 2] = rows[i * channels + 2]
    rgba[i * 4 + 3] = channels === 4 ? rows[i * channels + 3] : 255
  }
  return { width, height, rgba }
}

function predictor(filter, left, up, upLeft) {
  switch (filter) {
    case 0:
      return 0
    case 1:
      return left
    case 2:
      return up
    case 3:
      return (left + up) >> 1
    default:
      return paeth(left, up, upLeft)
  }
}

function paeth(a, b, c) {
  const p = a + b - c
  const pa = Math.abs(p - a)
  const pb = Math.abs(p - b)
  const pc = Math.abs(p - c)
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c
}

function encodePng(width, height, rgba) {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header[8] = 8
  header[9] = 6
  const raw = Buffer.alloc(height * (width * 4 + 1))
  for (let y = 0; y < height; y++) {
    rgba.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4)
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ])
}

function tileSignedDistance(x, y, half) {
  const qx = Math.abs(x) - (half - CORNER_EXTENT)
  const qy = Math.abs(y) - (half - CORNER_EXTENT)
  if (qx > 0 && qy > 0) {
    const f = (qx / CORNER_EXTENT) ** CORNER_EXPONENT + (qy / CORNER_EXTENT) ** CORNER_EXPONENT
    return (f ** (1 / CORNER_EXPONENT) - 1) * CORNER_EXTENT
  }
  return Math.max(qx, qy) - CORNER_EXTENT
}

// Abramowitz-Stegun 7.1.26, as in the runtime template.
function erfc(value) {
  const z = Math.abs(value)
  const t = 1 / (1 + 0.3275911 * z)
  const poly =
    t *
    (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429))))
  const result = poly * Math.exp(-z * z)
  return value >= 0 ? result : 2 - result
}

/** The picture on Apple's tile: resized to 824, masked to the icon shape, with Apple's shadow. */
function macTile(sourcePath) {
  const tag = path.basename(sourcePath, path.extname(sourcePath))
  const tile = decodePng(resized(sourcePath, MAC_TILE))
  const half = MAC_TILE / 2
  const center = CANVAS / 2
  const out = Buffer.alloc(CANVAS * CANVAS * 4)
  for (let y = 0; y < CANVAS; y++) {
    const dy = y + 0.5 - center
    for (let x = 0; x < CANVAS; x++) {
      const dx = x + 0.5 - center
      const coverage = Math.min(1, Math.max(0, 0.5 - tileSignedDistance(dx, dy, half)))
      const index = (y * CANVAS + x) * 4
      const tileX = x - TILE_INSET
      const tileY = y - TILE_INSET
      let artAlpha = 0
      if (coverage > 0 && tileX >= 0 && tileY >= 0 && tileX < MAC_TILE && tileY < MAC_TILE) {
        const source = (tileY * MAC_TILE + tileX) * 4
        tile.rgba.copy(out, index, source, source + 3)
        artAlpha = (tile.rgba[source + 3] / 255) * coverage
      }
      let shadowAlpha = 0
      if (artAlpha < 1) {
        const distance = tileSignedDistance(dx, dy - SHADOW_OFFSET_Y, half)
        shadowAlpha = SHADOW_OPACITY * 0.5 * erfc(distance / (SHADOW_SIGMA * Math.SQRT2))
      }
      const alpha = artAlpha + shadowAlpha * (1 - artAlpha)
      // Straight alpha: the black shadow darkens the art's edge by its share of the pixel.
      const share = alpha > 0 ? artAlpha / alpha : 0
      for (let channel = 0; channel < 3; channel++) {
        out[index + channel] = Math.round(out[index + channel] * share)
      }
      out[index + 3] = Math.round(255 * alpha)
    }
  }
  const file = path.join(work, `${tag}-mac-1024.png`)
  writeFileSync(file, encodePng(CANVAS, CANVAS, out))
  return file
}

function sized(master, size, name) {
  const file = path.join(work, name)
  resizePng(master, size, file)
  return file
}

function writeIcns(master, target) {
  const iconset = path.join(work, 'icon.iconset')
  mkdirSync(iconset)
  for (const size of [16, 32, 128, 256, 512]) {
    sized(master, size, `icon.iconset/icon_${size}x${size}.png`)
    sized(master, size * 2, `icon.iconset/icon_${size}x${size}@2x.png`)
  }
  run('iconutil', ['-c', 'icns', '-o', target, iconset])
}

function writeIco(sourcePath, target) {
  const sizes = [16, 24, 32, 48, 64, 128, 256]
  const images = sizes.map((size) => readFileSync(resized(sourcePath, size)))
  const header = Buffer.alloc(6 + 16 * sizes.length)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(sizes.length, 4)
  let offset = header.length
  sizes.forEach((size, index) => {
    const entry = 6 + 16 * index
    header[entry] = size >= 256 ? 0 : size
    header[entry + 1] = size >= 256 ? 0 : size
    header.writeUInt16LE(1, entry + 4)
    header.writeUInt16LE(32, entry + 6)
    header.writeUInt32LE(images[index].length, entry + 8)
    header.writeUInt32LE(offset, entry + 12)
    offset += images[index].length
  })
  writeFileSync(target, Buffer.concat([header, ...images]))
}

function out(relative) {
  const target = path.join(outRoot, relative)
  mkdirSync(path.dirname(target), { recursive: true })
  return target
}

function writePreviewWebp(previewPng, name) {
  run('cwebp', [
    '-quiet',
    '-q',
    '90',
    '-alpha_q',
    '100',
    previewPng,
    '-o',
    out(`src/renderer/src/assets/app-icons/${name}`)
  ])
}

try {
  const dayMac = macTile(daySource)
  const nightMac = macTile(nightSource)
  writeIcns(dayMac, out('resources/build/icon.icns'))
  writeIco(daySource, out('resources/build/icon.ico'))
  copyFileSync(resized(daySource, CANVAS), out('resources/build/icon.png'))
  copyFileSync(resized(daySource, 256), out('resources/icon.png'))
  copyFileSync(resized(nightSource, 256), out('resources/icon-night.png'))
  copyFileSync(resized(daySource, 256), out('resources/icon-dev.png'))
  copyFileSync(sized(dayMac, 256, 'day-mac-256.png'), out('resources/icon-dev-mac.png'))
  copyFileSync(sized(nightMac, 256, 'night-mac-256.png'), out('resources/icon-dev-mac-night.png'))
  copyFileSync(dayMac, out('resources/app-icons/knotport-classic-day-mac.png'))
  copyFileSync(nightMac, out('resources/app-icons/knotport-classic-night-mac.png'))
  copyFileSync(resized(daySource, CANVAS), out('resources/app-icons/knotport-watercolor.png'))
  copyFileSync(dayMac, out('resources/app-icons/knotport-watercolor-mac.png'))
  copyFileSync(dayMac, out('resources/app-icons/knotport-blue.png'))
  const dayPreview = sized(dayMac, 256, 'day-preview-256.png')
  for (const name of [
    'knotport-classic-day-preview.webp',
    'knotport-watercolor-preview.webp',
    'knotport-blue-preview.webp'
  ]) {
    writePreviewWebp(dayPreview, name)
  }
  const nightPreview = sized(nightMac, 256, 'night-preview-256.png')
  writePreviewWebp(nightPreview, 'knotport-classic-night-preview.webp')
  copyFileSync(resized(daySource, CANVAS), out('mobile/assets/icon.png'))
  copyFileSync(resized(daySource, CANVAS), out('mobile/assets/adaptive-icon.png'))
  copyFileSync(resized(daySource, 48), out('mobile/assets/favicon.png'))
  console.log(`app icons written under ${outRoot}`)
} finally {
  rmSync(work, { recursive: true, force: true })
}
