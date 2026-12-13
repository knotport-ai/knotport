import { describe, expect, it } from 'vitest'
import { UPSTREAM_SERVICES_ENABLED } from './upstream-services'

describe('upstream services', () => {
  it('ship switched off', () => {
    expect(UPSTREAM_SERVICES_ENABLED).toBe(false)
  })
})
