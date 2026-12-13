import { describe, expect, it } from 'vitest'
import { computeUcpCapabilityIntersection } from './ucp-intersection'
import type { UcpProfile } from './ucp-wire'

function makeProfile(
  version: string,
  capabilities: UcpProfile['ucp']['capabilities'],
  paymentHandlers: UcpProfile['ucp']['payment_handlers'] = {}
): Pick<UcpProfile, 'ucp'> {
  return {
    ucp: {
      version,
      services: {},
      capabilities,
      payment_handlers: paymentHandlers
    }
  }
}

describe('computeUcpCapabilityIntersection', () => {
  it('fails with 422 version_unsupported when protocol versions do not overlap', () => {
    const result = computeUcpCapabilityIntersection({
      businessProfile: makeProfile('2026-08-25', {
        'dev.ucp.shopping.checkout': [{ version: '2026-08-25' }]
      }),
      platformProfile: makeProfile('2025-01-01', {
        'dev.ucp.shopping.checkout': [{ version: '2025-01-01' }]
      }),
      continueUrl: 'https://knotport.com/g/ceramic-studio/store'
    })

    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.errorCode).toBe('version_unsupported')
      expect(result.httpStatus).toBe(422)
      expect(result.continueUrl).toBe('https://knotport.com/g/ceramic-studio/store')
    }
  })

  it('intersects by name and selects the highest mutual YYYY-MM-DD version', () => {
    const result = computeUcpCapabilityIntersection({
      businessProfile: makeProfile('2026-08-25', {
        'dev.ucp.shopping.checkout': [{ version: '2026-04-08' }, { version: '2026-08-25' }],
        'dev.ucp.shopping.catalog.search': [{ version: '2026-04-08' }, { version: '2026-08-25' }],
        'dev.ucp.common.ask': [{ version: '2026-08-25' }]
      }),
      platformProfile: makeProfile('2026-08-25', {
        'dev.ucp.shopping.checkout': [{ version: '2026-04-08' }, { version: '2026-08-25' }],
        'dev.ucp.shopping.catalog.search': [{ version: '2026-04-08' }],
        'dev.ucp.common.ask': [{ version: '2026-01-01' }]
      })
    })

    expect(result.ok).toBe(true)
    if (!result.ok) {
      return
    }
    expect(result.capabilities['dev.ucp.shopping.checkout']?.[0]?.version).toBe('2026-08-25')
    expect(result.capabilities['dev.ucp.shopping.catalog.search']?.[0]?.version).toBe('2026-04-08')
    expect(result.capabilities['dev.ucp.common.ask']).toBeUndefined()
  })

  it('prunes orphaned extensions iteratively until fixed point and handles multi-parent extends', () => {
    const result = computeUcpCapabilityIntersection({
      businessProfile: makeProfile('2026-08-25', {
        'dev.ucp.shopping.cart': [{ version: '2026-08-25' }],
        'dev.ucp.shopping.checkout': [{ version: '2026-08-25' }],
        'dev.ucp.shopping.discount': [
          { version: '2026-08-25', extends: 'dev.ucp.shopping.checkout' }
        ],
        'com.knotport.discount_extra': [
          { version: '2026-08-25', extends: 'dev.ucp.shopping.discount' }
        ],
        'dev.ucp.shopping.buyer_consent': [
          {
            version: '2026-08-25',
            extends: ['dev.ucp.shopping.cart', 'dev.ucp.shopping.checkout']
          }
        ]
      }),
      platformProfile: makeProfile('2026-08-25', {
        // Platform supports cart and extensions, but NOT checkout
        'dev.ucp.shopping.cart': [{ version: '2026-08-25' }],
        'dev.ucp.shopping.discount': [
          { version: '2026-08-25', extends: 'dev.ucp.shopping.checkout' }
        ],
        'com.knotport.discount_extra': [
          { version: '2026-08-25', extends: 'dev.ucp.shopping.discount' }
        ],
        'dev.ucp.shopping.buyer_consent': [
          {
            version: '2026-08-25',
            extends: ['dev.ucp.shopping.cart', 'dev.ucp.shopping.checkout']
          }
        ]
      })
    })

    expect(result.ok).toBe(true)
    if (!result.ok) {
      return
    }
    expect(Object.keys(result.capabilities).sort()).toEqual([
      'dev.ucp.shopping.buyer_consent',
      'dev.ucp.shopping.cart'
    ])
    expect(result.prunedExtensions.sort()).toEqual([
      'com.knotport.discount_extra',
      'dev.ucp.shopping.discount'
    ])
  })

  it('returns 200 capabilities_incompatible when required capability is missing after pruning', () => {
    const result = computeUcpCapabilityIntersection({
      businessProfile: makeProfile('2026-08-25', {
        'dev.ucp.shopping.checkout': [{ version: '2026-08-25' }],
        'com.knotport.negotiation': [
          { version: '2026-08-25', extends: 'dev.ucp.shopping.checkout' }
        ]
      }),
      platformProfile: makeProfile('2026-08-25', {
        'com.knotport.negotiation': [
          { version: '2026-08-25', extends: 'dev.ucp.shopping.checkout' }
        ]
      }),
      requiredCapability: 'com.knotport.negotiation',
      continueUrl: 'https://knotport.com/g/ceramic-studio/store'
    })

    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.errorCode).toBe('capabilities_incompatible')
      expect(result.httpStatus).toBe(200)
      expect(result.activeCapabilities).toEqual({})
    }
  })
})
