import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { createInstance } from 'i18next'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import type {
  LeaseHealth,
  ResourceTelemetrySnapshot
} from '../../../../../shared/orchestration/resource-telemetry'
import { TranslationScopeContext, type Translate } from '@/i18n/use-translate'
import { ResourceMonitor, RecoveryOverlay } from './ResourceMonitor'
import { initialRecovery, resourcePool } from './remediation'

const sample: ResourceTelemetrySnapshot = {
  v: 1,
  seq: 1,
  sampledAtMs: 100,
  source: 'native',
  stale: false,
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
}

const live: LeaseHealth = {
  active: 2,
  ambiguous: 1,
  departed: 3,
  missing: 0,
  mismatched: 0,
  orphaned: 1,
  cursor: 24,
  connection: 'live',
  resynced: false
}

// Use the built desktop stylesheet and a headless layout engine. DOM simulators
// report zero rectangles even when adding the indicator moves adjacent controls.
it.runIf(process.env.KNOTPORT_TEST_LEASE_LAYOUT === '1')(
  'reserves the same bar and detail geometry across lease transitions in every translated catalog',
  async () => {
    const { chromium } = await import('playwright')
    const assets = join(process.cwd(), 'out/renderer/assets')
    const css = (await readdir(assets)).find((name) => /^client-.*\.css$/.test(name))
    if (!css) {
      throw new Error('Build the renderer before the layout test')
    }
    const browser = await chromium.launch({
      headless: true,
      executablePath: process.env.KNOTPORT_TEST_HEADLESS_SHELL
    })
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
        await i18n.init({
          lng: lang,
          resources: { [lang]: { translation: { shadowLeases: catalog.shadowLeases } } }
        })
        const translate: Translate = (key, fallback, options) =>
          String(i18n.t(key, { ...options, defaultValue: fallback }))
        const scope = Object.freeze({ intlLocale: lang, t: translate })
        for (const width of [760, 1400]) {
          await page.setViewportSize({ width, height: 900 })
          let baseline
          for (const leases of [
            undefined,
            live,
            { ...live, active: 100, connection: 'reconnecting' as const },
            { ...live, resynced: true, cursor: 90001 }
          ]) {
            const pool = resourcePool({ ...sample, leases })
            const html = renderToStaticMarkup(
              <TranslationScopeContext.Provider value={scope}>
                <RecoveryOverlay pool={pool} state={initialRecovery} onClose={() => {}} />
                <ResourceMonitor open pool={pool} state={initialRecovery} onOpenChange={() => {}} />
              </TranslationScopeContext.Provider>
            )
            const boxes = await page.evaluate((markup) => {
              document.body.innerHTML = markup
              const targets = document.querySelectorAll(
                '[data-resource-monitor] > div,[data-recovery-overlay],[data-lease-slot],[data-resource-value]'
              )
              return [...targets].map((element) => {
                const { x, y, width, height } = element.getBoundingClientRect()
                const slot = element.hasAttribute('data-lease-slot')
                return [
                  x,
                  y,
                  width,
                  height,
                  ...(slot ? [] : [element.scrollWidth, element.scrollHeight])
                ]
              })
            }, html)
            expect(boxes.length).toBeGreaterThan(6)
            expect(boxes.every(([, , w, h]) => w > 0 && h > 0)).toBe(true)
            baseline ??= boxes
            expect(boxes).toEqual(baseline)
          }
        }
      }
    } finally {
      await browser.close()
    }
  },
  20000
)
