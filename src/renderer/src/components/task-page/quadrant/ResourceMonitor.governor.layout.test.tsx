import { existsSync } from 'node:fs'
import { expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { compile } from '@tailwindcss/node'
import { chromium } from 'playwright'
import type { GovernorState } from '../../../../../shared/orchestration/scheduler'
import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { createInstance } from 'i18next'
import { TranslationScopeContext, type Translate } from '@/i18n/use-translate'
import { RecoveryOverlay, ResourceMonitor } from './ResourceMonitor'
import { initialRecovery, resourcePool } from './remediation'

// Unit-only hosts may not have a Playwright browser. An explicitly configured executable must work.
const executablePath =
  process.env.KNOTPORT_TEST_HEADLESS_SHELL ?? process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
it.skipIf(!executablePath && !existsSync(chromium.executablePath()))(
  'keeps live metric boxes fixed across loading, mode changes and resubscription',
  async () => {
    const fixed: GovernorState = {
      effectiveLimit: 9,
      configuredMax: 10,
      policyMode: 'static',
      pressureState: 'off',
      lastDecisionReason: 'fixed',
      holdRemainingMs: 0,
      queueDepth: 0
    }
    const frames = [
      undefined,
      fixed,
      { ...fixed, effectiveLimit: 10, policyMode: 'adaptive' as const },
      undefined
    ]
    const markup = frames.map((governor) =>
      renderToStaticMarkup(
        <ResourceMonitor
          open={false}
          onOpenChange={() => {}}
          state={initialRecovery}
          pool={{ ...resourcePool(), governor }}
        />
      )
    )
    const builder = await compile('@import "tailwindcss";', {
      base: process.cwd(),
      onDependency: () => {}
    })
    const css = builder.build(
      markup.flatMap((html) =>
        Array.from(html.matchAll(/class="([^"]+)"/g), (m) => m[1]).flatMap((v) => v.split(' '))
      )
    )
    const browser = await chromium.launch({
      headless: true,
      executablePath
    })
    try {
      const page = await browser.newPage()
      for (const width of [820, 1600]) {
        await page.setViewportSize({ width, height: 240 })
        let first: unknown
        for (const html of markup) {
          await page.setContent(`<style>${css}</style>${html}`)
          const bounds = await page.locator('[data-resource-value]').evaluateAll((elements) =>
            elements.map((element) => {
              const { x, y, width, height } = element.getBoundingClientRect()
              return { x, y, width, height }
            })
          )
          expect(bounds.length).toBeGreaterThanOrEqual(5)
          expect(bounds[1].x).toBeGreaterThan(bounds[0].x)
          first ??= bounds
          expect(bounds).toEqual(first)
        }
      }
    } finally {
      await browser.close()
    }
  },
  30000
)

it.runIf(process.env.KNOTPORT_TEST_LEASE_LAYOUT === '1')(
  'holds both lease and governor slots steady together in the built desktop layout',
  async () => {
    const assets = join(process.cwd(), 'out/renderer/assets')
    const css = (await readdir(assets)).find((file) => /^client-.*\.css$/.test(file))
    if (!css) {
      throw new Error('Build the renderer before the combined layout test')
    }
    const browser = await chromium.launch({ headless: true, executablePath })
    try {
      const page = await browser.newPage({ reducedMotion: 'reduce' })
      await page.addStyleTag({ path: join(assets, css) })
      for (const lang of ['en', 'zh', 'zh-Hant']) {
        const catalog = JSON.parse(
          await readFile(
            join(process.cwd(), 'src/renderer/src/i18n/locales', `${lang}.json`),
            'utf8'
          )
        )
        const i18n = createInstance()
        await i18n.init({ lng: lang, resources: { [lang]: { translation: catalog } } })
        const t: Translate = (key, fallback, options) =>
          String(i18n.t(key, { ...options, defaultValue: fallback }))
        const scope = Object.freeze({ intlLocale: lang, t })
        for (const width of [760, 1400]) {
          await page.setViewportSize({ width, height: 900 })
          let first: unknown
          for (const active of [0, 9, 100, 0]) {
            const governor: GovernorState | undefined = active
              ? {
                  effectiveLimit: active,
                  configuredMax: 100,
                  policyMode: active === 9 ? 'static' : 'adaptive',
                  pressureState: active === 9 ? 'off' : 'pressure',
                  lastDecisionReason: active === 9 ? 'fixed' : 'cpu',
                  holdRemainingMs: active === 9 ? 0 : 4200,
                  queueDepth: active
                }
              : undefined
            const pool = {
              ...resourcePool({
                v: 1,
                seq: 1,
                sampledAtMs: 100,
                source: 'native',
                stale: false,
                leases: active
                  ? {
                      active,
                      ambiguous: 0,
                      departed: 2,
                      missing: 0,
                      mismatched: 0,
                      orphaned: 0,
                      cursor: active,
                      connection: active === 9 ? 'live' : 'reconnecting',
                      resynced: active === 100
                    }
                  : undefined,
                host: {
                  cpuBusyPct: 10,
                  foregroundHeadroomPct: 80,
                  ramUsedMiB: 2,
                  ramTotalMiB: 4,
                  swapUsedMiB: null,
                  diskFreeGiB: 80,
                  diskTotalGiB: 100,
                  memoryPressure: 'normal'
                },
                power: {
                  source: 'ac',
                  chargePct: 84,
                  remainingMinutes: null,
                  thermal: 'nominal',
                  lowPowerMode: false,
                  policyMode: 'ac-full'
                }
              }),
              governor
            }
            const markup = renderToStaticMarkup(
              <TranslationScopeContext.Provider value={scope}>
                <RecoveryOverlay pool={pool} state={initialRecovery} onClose={() => {}} />
                <ResourceMonitor open pool={pool} state={initialRecovery} onOpenChange={() => {}} />
              </TranslationScopeContext.Provider>
            )
            const boxes = await page.evaluate((html) => {
              document.body.innerHTML = html
              return [
                ...document.querySelectorAll(
                  '[data-resource-monitor] > div,[data-recovery-overlay],[data-resource-value],[data-governor-slot],[data-lease-slot]'
                )
              ].map((element) => {
                const { x, y, width, height } = element.getBoundingClientRect()
                return [x, y, width, height]
              })
            }, markup)
            expect(await page.locator('[data-lease-slot]').count()).toBe(2)
            expect(await page.locator('[data-governor-slot]').count()).toBe(2)
            expect(await page.locator('[data-lease-health]').count()).toBe(active ? 1 : 0)
            expect(await page.locator('[data-governor-slot] button').count()).toBe(active ? 1 : 0)
            expect(boxes.every(([, , w, h]) => w > 0 && h > 0)).toBe(true)
            first ??= boxes
            expect(boxes).toEqual(first)
          }
        }
      }
    } finally {
      await browser.close()
    }
  },
  20000
)
