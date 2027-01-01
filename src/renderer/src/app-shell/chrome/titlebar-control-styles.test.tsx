// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { SidebarToggleIcon } from '@/components/icons/SidebarToggleIcon'

afterEach(cleanup)

const css = readFileSync(
  resolve(process.cwd(), 'src/renderer/src/assets/main.css'),
  'utf8'
).replace(/\/\*[\s\S]*?\*\//g, '')

type Rule = { selector: string; body: string }

/** Every innermost rule that names one of the titlebar's own button classes. */
const rules: Rule[] = [...css.matchAll(/([^{};]+)\{([^{}]*)\}/g)]
  .map((match) => ({
    selector: match[1].replace(/\s+/g, ' ').trim(),
    body: match[2].replace(/\s+/g, ' ').trim()
  }))
  .filter(({ selector }) => /\.(sidebar-toggle|titlebar-icon-button)\b/.test(selector))

const body = (selector: string): string | undefined =>
  rules.find((rule) => rule.selector === selector)?.body

describe('titlebar controls', () => {
  it('gives the arrows no color of their own, so they rest in the toggles’ muted ink', () => {
    expect(body('.sidebar-toggle')).toContain('color: var(--muted-foreground);')
    expect(body('.sidebar-toggle-compact')).toBe('padding: 4px 5px;')
    expect(body('.sidebar-toggle:disabled')).toContain('opacity: 0.45;')
    expect(rules.filter(({ selector }) => selector.includes('-compact:'))).toEqual([])
  })

  it('has one hover, the rail’s tile, and none where a tap would leave it on', () => {
    const hover = rules.filter(({ selector }) => selector.includes(':hover'))
    expect(hover).toEqual([
      {
        selector: ':is(.sidebar-toggle, .titlebar-icon-button):not(:disabled):hover',
        body: 'background: color-mix(in srgb, var(--worktree-sidebar-foreground) 6%, transparent); color: var(--foreground);'
      }
    ])
    expect(css).toMatch(
      /@media \(hover: hover\) \{\s*:is\(\.sidebar-toggle, \.titlebar-icon-button\)/
    )
    const rail = readFileSync(
      resolve(process.cwd(), 'src/renderer/src/components/app-rail/AppRailButton.tsx'),
      'utf8'
    )
    expect(rail).toContain('hover:bg-worktree-sidebar-foreground/6')
  })

  it('draws a focus ring for the keyboard only', () => {
    const focus = rules.filter(({ selector }) => selector.includes(':focus'))
    expect(focus).toEqual([
      {
        selector: ':is(.sidebar-toggle, .titlebar-icon-button):focus-visible',
        body: 'outline: 2px solid var(--muted-foreground); outline-offset: 1px;'
      }
    ])
  })
})

describe('SidebarToggleIcon', () => {
  it.each(['left', 'right'] as const)('tints the %s pane instead of filling it solid', (side) => {
    const { container } = render(<SidebarToggleIcon side={side} />)
    const pane = container.querySelector('path')!
    expect(pane.getAttribute('fill')).toBe('currentColor')
    const opacity = Number(pane.getAttribute('fill-opacity'))
    // Lighter than the outline, and still dark enough to show which side it is.
    expect(opacity).toBeGreaterThanOrEqual(0.25)
    expect(opacity).toBeLessThanOrEqual(0.5)
    expect(container.querySelector('rect')!.getAttribute('stroke')).toBe('currentColor')
  })
})
