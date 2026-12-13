import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { getDropIndicatorClasses } from './drop-indicator'
import { TAB_STRIP_GAP_PX, TAB_STRIP_INSET_PX } from './tab-strip-pill-metrics'

describe('tab-strip-pill-metrics CSS token sync', () => {
  it('keeps TAB_STRIP_GAP_PX (2px) and TAB_STRIP_INSET_PX (6px) in sync with main.css', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/renderer/src/assets/main.css'), 'utf8')
    const gapMatch = css.match(/--tab-strip-gap:\s*(\d+)px;/)
    const insetMatch = css.match(/--tab-strip-inset:\s*(\d+)px;/)

    expect(TAB_STRIP_GAP_PX).toBe(2)
    expect(TAB_STRIP_INSET_PX).toBe(6)
    expect(Number(gapMatch?.[1])).toBe(TAB_STRIP_GAP_PX)
    expect(Number(insetMatch?.[1])).toBe(TAB_STRIP_INSET_PX)
  })

  it('keeps drop indicators, docked backing, and inter-tab dividers tied to --tab-strip-gap', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/renderer/src/assets/main.css'), 'utf8')

    expect(css).toContain('--tab-strip-dock-start: var(--tab-strip-inset);')
    expect(css).toContain('--tab-strip-dock-end: var(--tab-strip-gap);')
    expect(css).toContain('.terminal-tab-strip[data-pinned-home-adjacent]')
    expect(css).toContain('inset-inline-start: calc(-1 * var(--tab-strip-dock-start));')
    expect(css).toContain('inset-inline-end: calc(-1 * var(--tab-strip-dock-end));')
    expect(css).toContain('inset-inline: calc(-1 * var(--tab-strip-gap));')
    expect(css).toContain('right: calc(-0.5 * var(--tab-strip-gap) - 0.5px);')

    const leftClasses = getDropIndicatorClasses('left')
    const rightClasses = getDropIndicatorClasses('right')
    expect(leftClasses).toContain('before:left-[calc(-1*(var(--tab-strip-gap)/2_+_2px))]')
    expect(leftClasses).toContain('before:w-[2px]')
    expect(rightClasses).toContain('after:right-[calc(-1*(var(--tab-strip-gap)/2_+_2px))]')
    expect(rightClasses).toContain('after:w-[2px]')
    expect(getDropIndicatorClasses(null)).toBe('')
  })
})
