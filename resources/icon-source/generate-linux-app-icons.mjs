#!/usr/bin/env node
// Writes the hicolor PNG sizes for the Linux packages from knotport-icon.png. Pure JavaScript, so
// Linux build hosts need none of the macOS tools generate-app-icons.mjs uses.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { PNG } from 'pngjs'

const repoRoot = resolve(import.meta.dirname, '../..')
const SOURCE = join(repoRoot, 'resources/icon-source/knotport-icon.png')

export const LINUX_ICON_SIZES = [16, 24, 32, 48, 64, 128, 256, 512]

/** Averages the source area under each target pixel; the icons only ever shrink. */
export function shrinkRgba({ width, height, data }, size) {
  if (width !== height || size > width) {
    throw new Error(`Cannot shrink a ${width}x${height} icon to ${size}px`)
  }
  const scale = width / size
  const output = Buffer.alloc(size * size * 4)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const sums = [0, 0, 0, 0]
      let area = 0
      for (let sy = Math.floor(y * scale); sy < Math.ceil((y + 1) * scale); sy++) {
        const rowWeight = Math.min(sy + 1, (y + 1) * scale) - Math.max(sy, y * scale)
        for (let sx = Math.floor(x * scale); sx < Math.ceil((x + 1) * scale); sx++) {
          const weight = rowWeight * (Math.min(sx + 1, (x + 1) * scale) - Math.max(sx, x * scale))
          const source = (sy * width + sx) * 4
          const alpha = data[source + 3] * weight
          // Weight colours by alpha so transparent pixels cannot tint an edge.
          sums[0] += data[source] * alpha
          sums[1] += data[source + 1] * alpha
          sums[2] += data[source + 2] * alpha
          sums[3] += alpha
          area += weight
        }
      }
      const target = (y * size + x) * 4
      for (let channel = 0; channel < 3; channel++) {
        output[target + channel] = sums[3] > 0 ? Math.round(sums[channel] / sums[3]) : 0
      }
      output[target + 3] = Math.round(sums[3] / area)
    }
  }
  return output
}

export function generateLinuxAppIcons(outputDirectory, source = SOURCE) {
  const picture = PNG.sync.read(readFileSync(source))
  rmSync(outputDirectory, { recursive: true, force: true })
  mkdirSync(outputDirectory, { recursive: true })
  return LINUX_ICON_SIZES.map((size) => {
    const icon = new PNG({ width: size, height: size })
    icon.data = shrinkRgba(picture, size)
    const file = join(outputDirectory, `${size}x${size}.png`)
    writeFileSync(file, PNG.sync.write(icon))
    return file
  })
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const output = resolve(process.argv[2] ?? join(repoRoot, 'out/linux-package-inputs/icons'))
  console.log(`Wrote ${generateLinuxAppIcons(output).length} Linux icons to ${output}`)
}
