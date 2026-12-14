import { expect, it } from 'vitest'
import { agentLaunchPickerPlacement } from './agent-launch-picker-placement'

it('uses the larger space above when a leading choice and controls would crowd out model rows', () => {
  expect(agentLaunchPickerPlacement({ top: 511, bottom: 543 }, 847, 12, 1)).toEqual({
    side: 'top',
    maxHeight: 499
  })
})

it('prefers below when the complete picker fits and takes the roomier side in a short window', () => {
  expect(agentLaunchPickerPlacement({ top: 600, bottom: 632 }, 1100, 12, 1)).toEqual({
    side: 'bottom',
    maxHeight: 456
  })
  expect(agentLaunchPickerPlacement({ top: 242, bottom: 274 }, 570, 12, 1)).toEqual({
    side: 'bottom',
    maxHeight: 284
  })
})
