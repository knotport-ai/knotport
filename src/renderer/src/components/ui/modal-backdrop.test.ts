// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { installBodyOverlayAttributes } from '@/lib/overlay-interaction/body-overlay-attributes'

const mainCss = readFileSync(join(import.meta.dirname, '../../assets/main.css'), 'utf8')
const motionCss = readFileSync(join(import.meta.dirname, 'overlay-motion.css'), 'utf8')

/** The flat rules in main.css (selector through closing brace) whose text holds every marker. */
function rulesWith(...markers: string[]): string[] {
  const rules = [...mainCss.matchAll(/[^{}]*\{[^{}]*\}/g)]
    .map(([rule]) => rule)
    .filter((rule) => markers.every((marker) => rule.includes(marker)))
  expect(rules.length, markers.join(' + ')).toBeGreaterThan(0)
  return rules
}

/** Every rule (selector through closing brace) in `css` whose selector names `.app-layout`. */
function appLayoutRules(css: string): string[] {
  return [...css.matchAll(/([^{}]*\.app-layout[^{}]*)\{([^}]*)\}/g)].map(
    ([, selector, body]) => `${selector.trim()} { ${body.trim()} }`
  )
}

describe('the app behind a modal', () => {
  it('keeps its full size: nothing scales or transforms the app shell', () => {
    for (const rule of [...appLayoutRules(mainCss), ...appLayoutRules(motionCss)]) {
      expect(rule).not.toMatch(/(^|[\s;{])(scale|transform|zoom)\s*:/)
    }
    expect(`${mainCss}\n${motionCss}`).not.toContain('data-modal-recede')
  })
})

describe('modal backdrop stacking and window edge', () => {
  let dispose: (() => void) | null = null
  let layout: HTMLElement
  let shell: HTMLElement
  let windowControls: HTMLElement

  beforeEach(() => {
    const style = document.createElement('style')
    // The window base rules the modal base must win over, then the modal's own rules.
    style.textContent = [
      ':root { --background: rgb(255, 255, 255); --shell-frame: rgb(244, 244, 245); }',
      'body { background-color: var(--background); }',
      ...rulesWith(':root[data-window-material]:not([data-theme-background]) body {'),
      ...rulesWith(
        ":root[data-sidebar-vibrancy='true']:not([data-theme-background], [data-reduce-effects]) body {"
      ),
      ...rulesWith('data-modal-overlay-open', 'background-color: var(--shell-frame)'),
      ...rulesWith('> :not(.window-controls) {\n  isolation: isolate;'),
      ...rulesWith('[data-radix-popper-content-wrapper][data-beneath-modal] {\n  z-index')
    ].join('\n')
    document.head.append(style)
    layout = document.createElement('div')
    layout.className = 'app-layout'
    shell = document.createElement('div')
    shell.className = 'app-shell-frame'
    windowControls = document.createElement('div')
    windowControls.className = 'window-controls'
    layout.append(shell, windowControls)
    document.body.append(layout)
    dispose = installBodyOverlayAttributes()
  })

  afterEach(() => {
    dispose?.()
    document.head.replaceChildren()
    document.body.replaceChildren()
    for (const name of ['data-window-material', 'data-sidebar-vibrancy', 'data-theme-background']) {
      document.documentElement.removeAttribute(name)
    }
  })

  function openModal(): HTMLElement {
    const overlay = document.createElement('div')
    overlay.dataset.slot = 'dialog-overlay'
    overlay.dataset.state = 'open'
    document.body.append(overlay)
    return overlay
  }

  async function modalOpen(open: boolean): Promise<void> {
    await expect.poll(() => document.body.hasAttribute('data-modal-overlay-open')).toBe(open)
  }

  const bodyBase = (): string => getComputedStyle(document.body).backgroundColor

  it("paints the window base in the shell frame's tone under a modal, in every window mode", async () => {
    const overlay = openModal()
    await modalOpen(true)
    for (const mode of [null, 'data-window-material', 'data-sidebar-vibrancy'] as const) {
      if (mode === 'data-sidebar-vibrancy') {
        document.documentElement.setAttribute(mode, 'true')
      } else if (mode) {
        document.documentElement.setAttribute(mode, 'mica')
      }
      // The blur fades the app's outer edge into this, so it must match the frame, not --background.
      expect(bodyBase(), mode ?? 'opaque').toBe('rgb(244, 244, 245)')
    }
    overlay.dataset.state = 'closed'
    await modalOpen(false)
    expect(bodyBase()).toMatch(/^(transparent|rgba\(0, 0, 0, 0\))$/)
  })

  it('leaves a theme image its own base', async () => {
    document.documentElement.setAttribute('data-theme-background', '')
    openModal()
    await modalOpen(true)
    expect(bodyBase()).toBe('rgb(255, 255, 255)')
  })

  it('isolates each app region under an open modal, but never the window controls', async () => {
    expect(getComputedStyle(shell).isolation).not.toBe('isolate')
    const overlay = openModal()
    await modalOpen(true)
    // An in-app layer at z-index 1000 can no longer climb over the scrim at z-50.
    expect(getComputedStyle(shell).isolation).toBe('isolate')
    expect(getComputedStyle(windowControls).isolation).not.toBe('isolate')
    overlay.dataset.state = 'closed'
    await modalOpen(false)
    expect(getComputedStyle(shell).isolation).not.toBe('isolate')
  })

  it('drops a floating layer that was open before the modal under its scrim', async () => {
    const chat = document.createElement('div')
    chat.dataset.activityPortalContainer = 'visible'
    const composerPill = document.createElement('div')
    composerPill.setAttribute('data-radix-popper-content-wrapper', '')
    composerPill.style.zIndex = '90'
    chat.append(composerPill)
    document.body.append(chat)
    expect(getComputedStyle(composerPill).zIndex).toBe('90')
    // It opened before the modal did, in an earlier task.
    await new Promise((resolve) => setTimeout(resolve, 10))

    const overlay = openModal()
    await expect.poll(() => getComputedStyle(composerPill).zIndex).toBe('auto')
    overlay.dataset.state = 'closed'
    await expect.poll(() => getComputedStyle(composerPill).zIndex).toBe('90')
  })
})
