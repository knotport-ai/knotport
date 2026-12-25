#!/usr/bin/env node
// Usage: node config/scripts/kp-ui-benchmark/kp-ui-gallery-shot.mjs [reference|live] --out <dir>
// Shoots the kp-ui benchmark gallery at 390 and 1280 pixels wide, Quiet light and dark, at 2x.
// Each gallery row is its own image, since a whole gallery is taller than one screenshot allows.
import { mkdir } from 'node:fs/promises'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { chromium } from 'playwright-core'
import { ensureFixtureServer } from '../component-fixtures/fixture-server-client.mjs'

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { out: { type: 'string' } }
})
const set = positionals[0] ?? 'reference'
if (!['reference', 'live'].includes(set) || !values.out) {
  console.error('Usage: kp-ui-gallery-shot.mjs [reference|live] --out <dir>')
  process.exit(2)
}
const outDir = path.resolve(values.out)
const READY_MS = 60_000

async function launch() {
  const failures = []
  for (const options of [{}, { channel: 'chrome' }, { channel: 'msedge' }]) {
    try {
      return await chromium.launch({ headless: true, ...options })
    } catch (error) {
      failures.push(String(error?.message ?? error).split('\n')[0])
    }
  }
  throw new Error(`No headless Chromium found.\n${failures.join('\n')}`)
}

async function shoot(browser, baseUrl, width, theme) {
  const id = `native-chat/kp-ui/KpUiBenchmarkGallery:${set}${width}`
  const context = await browser.newContext({
    viewport: { width, height: 900 },
    deviceScaleFactor: 2,
    colorScheme: theme
  })
  try {
    const page = await context.newPage()
    await page.goto(`${baseUrl}/fixtures.html?id=${encodeURIComponent(id)}&theme=${theme}`)
    await page.waitForFunction(
      () => ['ready', 'error'].includes(document.documentElement.dataset.fixtureState ?? ''),
      undefined,
      { timeout: READY_MS }
    )
    const failure = await page.evaluate(() => document.documentElement.dataset.fixtureError ?? null)
    if (failure) {
      throw new Error(`${id} [${theme}]: ${failure}`)
    }
    const rows = page.locator('[data-kp-ui-gallery-row]')
    const files = []
    for (let index = 0; index < (await rows.count()); index++) {
      const file = path.join(
        outDir,
        `${set}-${width}-${theme}-${String(index + 1).padStart(2, '0')}.png`
      )
      await rows.nth(index).screenshot({ path: file, animations: 'disabled' })
      files.push(file)
    }
    return files
  } finally {
    await context.close()
  }
}

async function main() {
  await mkdir(outDir, { recursive: true })
  const server = await ensureFixtureServer({
    onStart: () => console.error('[gallery] starting the fixture server…')
  })
  const browser = await launch()
  try {
    for (const width of [390, 1280]) {
      for (const theme of ['light', 'dark']) {
        const files = await shoot(browser, server.url, width, theme)
        console.log(`${width} ${theme}: ${files.length} images`)
      }
    }
  } finally {
    await browser.close()
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
})
