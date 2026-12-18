// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import {
  AvatarUnreadBadge,
  avatarUnreadBadgeCutout,
  avatarUnreadBadgeGeometry,
  combineCutouts
} from './AvatarUnreadBadge'

afterEach(cleanup)

const SVG_PREFIX = 'url("data:image/svg+xml,'

// The stylesheet as written: the test runner stubs CSS imports.
const css = readFileSync(join(import.meta.dirname, '../../assets/main.css'), 'utf8')

/** Every innermost rule's selector and declarations, comments dropped. */
function cssRules(): { selector: string; body: string }[] {
  const plain = css.replace(/\/\*[\s\S]*?\*\//g, '')
  return [...plain.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector, body]) => ({
    selector: selector!.trim(),
    body: body!
  }))
}

const paintsBackground = (body: string): boolean => /(^|;)\s*background(-[a-z]+)?\s*:/.test(body)

function cutoutSvg(count: number): string {
  const mask = avatarUnreadBadgeCutout(count, 28)!.maskImage!
  return decodeURIComponent(mask.slice(SVG_PREFIX.length, -2))
}

describe('avatarUnreadBadgeGeometry', () => {
  it('widens by digit count and caps the text at 99+', () => {
    expect(avatarUnreadBadgeGeometry(0)).toBeNull()
    expect(avatarUnreadBadgeGeometry(1)).toEqual({ text: '1', width: 14, centerFromRight: 3 })
    expect(avatarUnreadBadgeGeometry(12)).toEqual({ text: '12', width: 20, centerFromRight: 4 })
    expect(avatarUnreadBadgeGeometry(100)).toEqual({ text: '99+', width: 26, centerFromRight: 7 })
    expect(avatarUnreadBadgeGeometry(128)?.text).toBe('99+')
  })

  it('keeps every badge and its 2px ring inside the 8px gap to the row text', () => {
    for (const count of [1, 12, 128]) {
      const { width, centerFromRight } = avatarUnreadBadgeGeometry(count)!
      expect(width / 2 - centerFromRight + 2).toBeLessThanOrEqual(8)
      expect(centerFromRight).toBeGreaterThanOrEqual(3)
    }
  })
})

describe('avatarUnreadBadgeCutout', () => {
  it('cuts an even-odd stadium, ring included, from a picture of the given size', () => {
    const svg = cutoutSvg(128)
    expect(svg).toContain("viewBox='0 0 28 28'")
    expect(svg).toContain("fill-rule='evenodd'")
    // 99+ is 26px wide: a 30×18 hole centred 7px in from the right edge and 3px down.
    expect(svg).toContain("d='M0 0H28V28H0ZM15 -6h12a9 9 0 0 1 9 9")
    // One digit: an 18px disc centred 3px inside the corner.
    expect(cutoutSvg(1)).toContain('M25 -6h0a9 9 0 0 1 9 9')
    expect(avatarUnreadBadgeCutout(0, 28)).toBeUndefined()
  })
})

describe('combineCutouts', () => {
  const status = {
    maskImage: 'radial-gradient(circle at 100% 100%, transparent 6px, #000 6.5px)',
    opacity: 0.4
  }

  it('intersects a status cutout with the unread cutout and keeps other declarations', () => {
    const combined = combineCutouts(status, avatarUnreadBadgeCutout(3, 28))!
    expect(combined.maskComposite).toBe('intersect')
    expect(combined.maskImage).toMatch(/^radial-gradient\(.*\), url\("data:image\/svg\+xml,/)
    expect(combined.maskSize).toBe('100% 100%')
    expect(combined.opacity).toBe(0.4)
  })

  it('passes a lone cutout through and nothing for none', () => {
    expect(combineCutouts(status, undefined)).toEqual(status)
    expect(combineCutouts(undefined, undefined)).toBeUndefined()
  })
})

describe('AvatarUnreadBadge', () => {
  it.each([
    [1, '1', '1 unread message'],
    [12, '12', '12 unread messages'],
    [100, '99+', '100 unread messages'],
    [128, '99+', '128 unread messages']
  ])('shows %i as %s and says the whole count', (count, text, label) => {
    const { container } = render(<AvatarUnreadBadge count={count} />)
    const badge = container.querySelector<HTMLElement>('[data-avatar-unread-badge]')!
    expect(badge.textContent).toBe(text)
    expect(badge.getAttribute('role')).toBe('img')
    expect(badge.getAttribute('aria-label')).toBe(label)
    expect(badge.style.height).toBe('14px')
    expect(badge.className).toContain('bg-unread-badge')
  })

  it('renders nothing while there is nothing unread', () => {
    const { container } = render(<AvatarUnreadBadge count={0} />)
    expect(container.querySelector('[data-avatar-unread-badge]')).toBeNull()
  })
})

describe('sidebar rows under an unread count', () => {
  it('paint no fill of their own, so the cutout rings the plain sidebar or its hover and selection washes', () => {
    const rules = cssRules()
    const unreadFills = rules.filter(
      ({ selector, body }) => /unread/i.test(selector) && paintsBackground(body)
    )
    expect(unreadFills).toEqual([])
    const bodyOf = (selector: string): string =>
      rules.find((rule) => rule.selector === selector)?.body ?? ''
    for (const selector of [
      "[data-sidebar-interactive-row]:not([data-sidebar-active-row='true']):not(:disabled):hover",
      ".dark [data-sidebar-interactive-row]:not([data-sidebar-active-row='true']):not(:disabled):hover",
      "[data-sidebar-active-row='true']",
      ".dark [data-sidebar-active-row='true']"
    ]) {
      expect(paintsBackground(bodyOf(selector)), selector).toBe(true)
    }
  })
})
