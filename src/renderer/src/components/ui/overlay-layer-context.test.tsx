// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import {
  layerZ,
  OVERLAY_TIER,
  OverlayLayerContext,
  ownLayerTier,
  useOverlayLayerZ
} from './overlay-layer-context'

afterEach(cleanup)

describe('layerZ', () => {
  it('keeps a surface on its own tier unless the layer it opened from is at or above it', () => {
    expect(layerZ(OVERLAY_TIER.dialog, 0)).toBe(50)
    expect(layerZ(OVERLAY_TIER.popover, 50)).toBe(60)
    expect(layerZ(OVERLAY_TIER.menu, 62)).toBe(70)
    expect(layerZ(OVERLAY_TIER.tooltip, 70)).toBe(90)
  })

  it('stacks one step above the layer it opened from when that is higher', () => {
    expect(layerZ(OVERLAY_TIER.popover, 60)).toBe(61)
    expect(layerZ(OVERLAY_TIER.dialog, 61)).toBe(62)
    expect(layerZ(OVERLAY_TIER.menu, 70)).toBe(71)
    expect(layerZ(OVERLAY_TIER.tooltip, 120)).toBe(121)
  })
})

describe('ownLayerTier', () => {
  it('reads a caller z class, the last one winning as in cn()', () => {
    expect(ownLayerTier(50, 'max-w-md z-[80]')).toBe(80)
    expect(ownLayerTier(50, 'z-50 z-[110]')).toBe(110)
    expect(ownLayerTier(50, '!z-[150] max-w-[360px]')).toBe(150)
    expect(ownLayerTier(60, 'z-40 w-72')).toBe(40)
  })

  it('ignores variant-prefixed and non-numeric z classes', () => {
    expect(ownLayerTier(50, 'sm:z-10 data-[state=open]:z-20 z-auto')).toBe(50)
    expect(ownLayerTier(60, undefined)).toBe(60)
  })

  it('prefers a numeric style z-index', () => {
    expect(ownLayerTier(90, 'z-[70]', { zIndex: 110 })).toBe(110)
    expect(ownLayerTier(90, undefined, { zIndex: '120' })).toBe(120)
  })
})

function Probe({ tier, name }: { tier: number; name: string }) {
  const layer = useOverlayLayerZ(tier)
  return (
    <span data-testid={name} data-z={layer.z} data-inline={layer.zIndex ?? 'none'}>
      {name}
    </span>
  )
}

function Layer({
  tier,
  name,
  children
}: {
  tier: number
  name: string
  children?: React.ReactNode
}) {
  const layer = useOverlayLayerZ(tier)
  return (
    <>
      <Probe tier={tier} name={name} />
      <OverlayLayerContext value={layer.z}>{children}</OverlayLayerContext>
    </>
  )
}

describe('useOverlayLayerZ', () => {
  it('passes each layer down through three nested levels', () => {
    render(
      <Layer tier={OVERLAY_TIER.popover} name="activity">
        <Layer tier={OVERLAY_TIER.popover} name="item">
          <Layer tier={OVERLAY_TIER.dialog} name="viewer">
            <Layer tier={OVERLAY_TIER.menu} name="menu">
              <Probe tier={OVERLAY_TIER.tooltip} name="tooltip" />
            </Layer>
          </Layer>
        </Layer>
      </Layer>
    )
    const read = (name: string) => {
      const element = screen.getByTestId(name)
      return [Number(element.dataset.z), element.dataset.inline]
    }
    expect(read('activity')).toEqual([60, 'none'])
    expect(read('item')).toEqual([61, '61'])
    expect(read('viewer')).toEqual([62, '62'])
    expect(read('menu')).toEqual([70, 'none'])
    expect(read('tooltip')).toEqual([90, 'none'])
  })

  it('sets no inline z-index for a surface opened from the app itself', () => {
    render(<Probe tier={OVERLAY_TIER.dialog} name="dialog" />)
    expect(screen.getByTestId('dialog').dataset.inline).toBe('none')
    expect(screen.getByTestId('dialog').dataset.z).toBe('50')
  })
})
