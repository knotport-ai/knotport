import { describe, it, expect, vi } from 'vitest'
import {
  spatialBudget,
  dockRatio,
  hasHorizontalSplit,
  type StagePreference
} from './spatial-budget'
import { onYieldedInspectorRequest, requestYieldedInspector } from './inspector-request'

const input = {
  horizontal: true,
  available: 1174,
  savedOpen: true,
  browser: true,
  wasNarrow: false
}
describe('workspace column budget', () => {
  it('never allocates an inspector alongside two columns, including restored splits', () => {
    const preferences: (StagePreference | undefined)[] = [undefined, 'dock', 'peek', 'inspector']
    for (const width of [800, 1024, 1280, 1440, 1728, 2560, 3840]) {
      for (const left of [0, 220, 298, 540]) {
        for (const browser of [true, false]) {
          for (const preference of preferences) {
            const available = width - left - 8
            const result = spatialBudget({ ...input, available, browser, preference })
            if (result.mode === 'dock') {
              expect(result.rightSidebarOpen).toBe(false)
              for (const requested of [0.15, 0.45, 0.85]) {
                const ratio = dockRatio(available, requested)
                expect(available * ratio).toBeGreaterThanOrEqual(439.999)
                expect(available * (1 - ratio)).toBeGreaterThanOrEqual(639.999)
              }
            } else {
              expect(['stack', 'peek']).toContain(result.mode)
            }
          }
        }
      }
    }
  })
  it('detects independent horizontal splits below a vertical root', () => {
    const leaf = { type: 'leaf', groupId: 'one' } as const
    expect(
      hasHorizontalSplit({
        type: 'split',
        direction: 'vertical',
        first: leaf,
        second: {
          type: 'split',
          direction: 'horizontal',
          first: { ...leaf, groupId: 'two' },
          second: { ...leaf, groupId: 'three' }
        }
      })
    ).toBe(true)
    expect(hasHorizontalSplit(leaf)).toBe(false)
  })
  it('peeks first and waits for 32 pixels of headroom to restore a requested dock', () => {
    expect(spatialBudget(input).mode).toBe('peek')
    const dock = { ...input, preference: 'dock' } as const
    expect(spatialBudget({ ...dock, available: 1080 }).mode).toBe('dock')
    expect(spatialBudget({ ...dock, available: 1079 }).mode).toBe('peek')
    expect(spatialBudget({ ...dock, available: 1111, wasNarrow: true }).mode).toBe('peek')
    expect(spatialBudget({ ...dock, available: 1112, wasNarrow: true }).mode).toBe('dock')
  })
  it.each([true, false])(
    'restores the saved inspector state (%s) after the last tool leaves',
    (savedOpen) => {
      for (const browser of [false, true, false]) {
        expect(
          spatialBudget({ ...input, savedOpen, browser, preference: 'dock' }).rightSidebarOpen
        ).toBe(false)
      }
      expect(spatialBudget({ ...input, savedOpen, horizontal: false }).rightSidebarOpen).toBe(
        savedOpen
      )
    }
  )
  it('lets a manual request show Home without adding another column', () => {
    const reveal = vi.fn()
    const dispose = onYieldedInspectorRequest(reveal)
    expect(requestYieldedInspector()).toBe(true)
    expect(reveal).toHaveBeenCalledOnce()
    expect(spatialBudget({ ...input, preference: 'inspector' })).toMatchObject({
      mode: 'stack',
      rightSidebarOpen: true
    })
    dispose()
    expect(requestYieldedInspector()).toBe(false)
  })
})

it('uses a single column when Home has priority, including after a resize', () => {
  const requested = { ...input, preference: 'inspector' } as const
  for (const available of [850, 1080, 1800]) {
    expect(spatialBudget({ ...requested, available })).toMatchObject({
      mode: 'stack',
      rightSidebarOpen: true
    })
  }
  expect(spatialBudget({ ...requested, savedOpen: false }).rightSidebarOpen).toBe(false)
})

it('keeps a mixed tool group in the sheet as its selected tab changes', () => {
  for (const browser of [true, false, true]) {
    expect(spatialBudget({ ...input, browser, preference: 'peek' })).toMatchObject({
      mode: 'peek',
      rightSidebarOpen: true
    })
    expect(spatialBudget({ ...input, browser, preference: 'parked' })).toMatchObject({
      mode: 'parked',
      rightSidebarOpen: true
    })
    expect(spatialBudget({ ...input, browser, preference: 'dock' })).toMatchObject({
      mode: 'dock',
      rightSidebarOpen: false
    })
  }
})
