import { describe, expect, it } from 'vitest'
import { KP_UI_TAG_NAMES } from './kp-ui-catalog'
import { KP_UI_COPY_POLICIES, kpUiCopyPolicy } from './kp-ui-copy-policy'

describe('what each kp-ui tag gives to a copied selection', () => {
  it('is stated for every tag a block can draw, and for no other', () => {
    expect(Object.keys(KP_UI_COPY_POLICIES).toSorted()).toEqual([...KP_UI_TAG_NAMES].toSorted())
  })

  it.each(KP_UI_TAG_NAMES)('is one of the three policies for %s', (tag) => {
    expect(['content', 'label-only', 'skip']).toContain(kpUiCopyPolicy(tag))
  })

  it('is nothing for a name the table does not hold', () => {
    expect(kpUiCopyPolicy('Hologram')).toBe('skip')
    expect(kpUiCopyPolicy('toString')).toBe('skip')
  })
})
