// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import {
  BOT_ITEM_GLYPHS,
  BOT_ITEM_GLYPH_DASH,
  BOT_ITEM_GLYPH_RING,
  BOT_ITEM_GLYPH_VIEW_BOX
} from '../../../../../shared/bots/bot-item-status-glyphs'
import { BotItemStatusGlyph } from './BotItemStatusGlyph'
import { BotItemStatusIcon } from './BotItemStatusIcon'

afterEach(cleanup)

const STATUSES = [
  'needs_you',
  'working',
  'waiting',
  'planned',
  'done',
  'failed',
  'canceled',
  'snoozed',
  'stale'
] as const

it.each(STATUSES)('renders shared %s strokes for rows, menus and summaries', (status) => {
  const { container } = render(
    <>
      <BotItemStatusGlyph status={status} />
      <BotItemStatusGlyph status={status} size="menu" />
      <BotItemStatusIcon status={status} />
      <BotItemStatusGlyph status={status} size="sidebar" />
    </>
  )
  const definition = BOT_ITEM_GLYPHS[status]
  const icons = [...container.children]
  expect(icons).toHaveLength(4)
  expect(icons.map((icon) => icon.getAttribute('class')?.split(' ')[0])).toEqual([
    'size-3.5',
    'size-4',
    'size-[9px]',
    'size-3'
  ])
  for (const icon of icons) {
    expect(icon.tagName).toBe('svg')
    expect(icon.getAttribute('data-bot-item-status')).toBe(status)
    expect(icon.getAttribute('aria-hidden')).toBe('true')
    expect(icon.getAttribute('viewBox')).toBe(
      status === 'needs_you' ? '-0.22 -0.3 14.8 14.8' : BOT_ITEM_GLYPH_VIEW_BOX
    )
    expect(icon.getAttribute('stroke')).toBe('currentColor')
    expect(icon.getAttribute('fill')).toBe('none')
    expect(icon.getAttribute('class')).not.toMatch(/bg-|rounded|lucide-hourglass/)
    expect(icon.querySelector('[fill], rect, image')).toBeNull()
    expect([...icon.querySelectorAll('path')].map((path) => path.getAttribute('d'))).toEqual(
      definition.paths ?? []
    )
    const ring = icon.querySelector('circle')
    if (definition.ring) {
      expect(ring?.getAttribute('r')).toBe(String(BOT_ITEM_GLYPH_RING.r))
      expect(ring?.getAttribute('stroke-dasharray')).toBe(
        definition.ring === 'dashed' ? BOT_ITEM_GLYPH_DASH : null
      )
    } else {
      expect(ring).toBeNull()
    }
  }
})

it('draws Waiting as a pause ring and Working as an open arc', () => {
  const { container } = render(
    <>
      <BotItemStatusGlyph status="waiting" />
      <BotItemStatusGlyph status="working" />
    </>
  )
  expect(container.querySelector('[data-bot-item-status="waiting"] path')?.getAttribute('d')).toBe(
    'M5.65 4.85v4.3m2.7-4.3v4.3'
  )
  expect(container.querySelector('[data-bot-item-status="working"] path')?.getAttribute('d')).toBe(
    'M7 1.75a5.25 5.25 0 1 1-5.25 5.25'
  )
})

it('names an icon-only indicator and gives it a native tooltip', () => {
  const { getByRole } = render(<BotItemStatusGlyph status="needs_you" label="Decision needed" />)
  const icon = getByRole('img', { name: 'Decision needed' })
  expect(icon.querySelector('title')?.textContent).toBe('Decision needed')
  expect(icon.querySelector('text')).toBeNull()
})
