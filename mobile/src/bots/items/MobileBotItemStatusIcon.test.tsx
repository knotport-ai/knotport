import { act, create, type ReactTestRenderer } from 'react-test-renderer'
import { afterEach, expect, it, vi } from 'vitest'
import {
  BOT_ITEM_GLYPHS,
  BOT_ITEM_GLYPH_RING,
  BOT_ITEM_GLYPH_VIEW_BOX
} from '../../../../src/shared/bots/bot-item-status-glyphs'
import { MobileBotItemStatusIcon } from './MobileBotItemStatusIcon'

const theme = vi.hoisted(() => {
  const state: { scheme: 'light' | 'dark' } = { scheme: 'light' }
  return state
})
vi.mock('../../theme/use-mobile-color-scheme', () => ({ useMobileColorScheme: () => theme.scheme }))
vi.mock('react-native-svg', () => ({ default: 'svg', Circle: 'circle', Path: 'path' }))

const STATUSES = [
  'needs_you',
  'working',
  'waiting',
  'planned',
  'done',
  'canceled',
  'snoozed',
  'stale',
  'decide'
] as const

let renderer: ReactTestRenderer
afterEach(() => act(() => renderer.unmount()))

it.each(['light', 'dark'] as const)(
  'draws the shared unfilled status paths in %s mode',
  (scheme) => {
    theme.scheme = scheme
    act(() => {
      renderer = create(
        <>
          {STATUSES.map((status) => (
            <MobileBotItemStatusIcon key={status} status={status} />
          ))}
        </>
      )
    })
    const icons = renderer.root.findAllByType('svg')
    expect(icons).toHaveLength(STATUSES.length)
    for (const [index, status] of STATUSES.entries()) {
      const icon = icons[index]!
      const definition = BOT_ITEM_GLYPHS[status]
      expect(icon.props).toMatchObject({
        accessible: false,
        width: 14,
        height: 14,
        viewBox: BOT_ITEM_GLYPH_VIEW_BOX,
        stroke: definition.color[scheme],
        strokeWidth: 1.5,
        fill: 'none'
      })
      expect(icon.findAllByType('path').map((path) => path.props.d)).toEqual(definition.paths ?? [])
      const circles = icon.findAllByType('circle')
      expect(circles).toHaveLength(definition.ring ? 1 : 0)
      if (definition.ring) {
        expect(circles[0]?.props).toMatchObject(BOT_ITEM_GLYPH_RING)
      }
    }
  }
)
