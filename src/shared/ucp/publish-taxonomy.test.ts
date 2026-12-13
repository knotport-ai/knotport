import { describe, expect, it } from 'vitest'
import {
  buildPublishTaxonomyMetadata,
  deriveUcpCapabilitiesForPublish,
  inferPublishTargetFromPath,
  mapPublishTargetToWireKind,
  mergePublishTaxonomyTags,
  normalizePublishCategoryInput,
  normalizePublishTypeInput,
  parseDeliveryInterfacesInput,
  resolvePublishTaxonomy,
  stripPublishTaxonomyTags
} from './publish-taxonomy'
import { inferResourceKindFromPath, normalizeResourceKindInput } from './ucp-resource-defaults'

describe('publish-taxonomy', () => {
  it('maps Content and Service subtypes to canonical wire kinds and never emits database', () => {
    expect(mapPublishTargetToWireKind('content', 'page')).toBe('website')
    expect(mapPublishTargetToWireKind('content', 'docs')).toBe('document_collection')
    expect(mapPublishTargetToWireKind('content', 'files')).toBe('document_collection')
    expect(mapPublishTargetToWireKind('service', 'store')).toBe('service')
    expect(mapPublishTargetToWireKind('service', 'booking')).toBe('service')
    expect(mapPublishTargetToWireKind('service', 'saas_api')).toBe('service')
    expect(mapPublishTargetToWireKind('service', 'skill_mcp')).toBe('bot_capability')

    // Legacy normalization helpers also never emit wire kind `database`.
    expect(normalizeResourceKindInput('database')).toBe('bot_capability')
    expect(normalizeResourceKindInput('store_db')).toBe('service')
    expect(normalizeResourceKindInput('store')).toBe('service')
    expect(normalizeResourceKindInput('skill_mcp')).toBe('bot_capability')
    expect(inferResourceKindFromPath('/data/shop.sqlite')).toBe('service')
    expect(inferResourceKindFromPath('/skills/code-review/SKILL.md')).toBe('bot_capability')
  })

  it('derives canonical UCP capabilities for Content and every Service subtype with delivery toggles', () => {
    expect(deriveUcpCapabilitiesForPublish('content', 'page', ['mcp', 'skill'])).toEqual([])
    expect(deriveUcpCapabilitiesForPublish('content', 'docs', [])).toEqual([])
    expect(deriveUcpCapabilitiesForPublish('content', 'files', [])).toEqual([])

    expect(deriveUcpCapabilitiesForPublish('service', 'store', ['ucp', 'mcp', 'skill'])).toEqual([
      'dev.ucp.shopping.catalog',
      'dev.ucp.shopping.cart',
      'dev.ucp.shopping.checkout',
      'dev.ucp.shopping.order',
      'dev.ucp.shopping.fulfillment',
      'com.knotport.negotiation',
      'com.knotport.mcp',
      'com.knotport.skill'
    ])

    expect(deriveUcpCapabilitiesForPublish('service', 'booking', ['ucp', 'mcp'])).toEqual([
      'dev.ucp.shopping.catalog',
      'dev.ucp.shopping.checkout',
      'dev.ucp.shopping.order',
      'com.knotport.negotiation',
      'com.knotport.mcp'
    ])

    expect(deriveUcpCapabilitiesForPublish('service', 'saas_api', ['ucp', 'skill'])).toEqual([
      'dev.ucp.shopping.catalog',
      'dev.ucp.shopping.checkout',
      'dev.ucp.shopping.order',
      'dev.ucp.identity',
      'com.knotport.skill'
    ])

    expect(deriveUcpCapabilitiesForPublish('service', 'skill_mcp', ['skill', 'mcp'])).toEqual([
      'com.knotport.skill',
      'com.knotport.mcp'
    ])

    expect(
      deriveUcpCapabilitiesForPublish('service', 'skill_mcp', ['skill', 'mcp', 'ucp'])
    ).toEqual([
      'com.knotport.skill',
      'com.knotport.mcp',
      'dev.ucp.shopping.checkout',
      'dev.ucp.shopping.order'
    ])
  })

  it('infers SKILL.md as service/skill_mcp, .sqlite as service/store private backing data, and docs/pages/files cleanly', () => {
    expect(inferPublishTargetFromPath('/repo/skills/deploy/SKILL.md')).toEqual({
      category: 'service',
      subtype: 'skill_mcp',
      wireKind: 'bot_capability',
      deliveryInterfaces: ['skill'],
      isPrivateBackingData: false
    })

    for (const dbPath of [
      '/data/shop.sqlite',
      '/data/shop.db',
      '/data/shop.sqlite3',
      '/data/analytics.duckdb'
    ]) {
      expect(inferPublishTargetFromPath(dbPath)).toEqual({
        category: 'service',
        subtype: 'store',
        wireKind: 'service',
        deliveryInterfaces: ['ucp', 'mcp', 'skill'],
        isPrivateBackingData: true
      })
    }

    expect(inferPublishTargetFromPath('/site/index.html')).toMatchObject({
      category: 'content',
      subtype: 'page',
      wireKind: 'website',
      deliveryInterfaces: [],
      isPrivateBackingData: false
    })

    expect(inferPublishTargetFromPath('/docs/handbook.md')).toMatchObject({
      category: 'content',
      subtype: 'docs',
      wireKind: 'document_collection',
      deliveryInterfaces: []
    })

    expect(inferPublishTargetFromPath('/assets/catalog.pdf')).toMatchObject({
      category: 'content',
      subtype: 'files',
      wireKind: 'document_collection',
      deliveryInterfaces: []
    })
  })

  it('round-trips taxonomy through metadata and wire-safe tags while stripping internal tags for display', () => {
    const metadata = buildPublishTaxonomyMetadata({
      category: 'service',
      subtype: 'booking',
      deliveryInterfaces: ['ucp', 'skill', 'web']
    })
    expect(metadata).toEqual({
      publishCategory: 'service',
      serviceType: 'booking',
      deliveryInterfaces: ['ucp', 'skill', 'web'],
      capabilities: [
        'dev.ucp.shopping.catalog',
        'dev.ucp.shopping.checkout',
        'dev.ucp.shopping.order',
        'com.knotport.negotiation',
        'com.knotport.skill'
      ]
    })

    const resolvedFromMeta = resolvePublishTaxonomy({
      resource_kind: 'service',
      metadata
    })
    expect(resolvedFromMeta).toMatchObject({
      category: 'service',
      subtype: 'booking',
      wireKind: 'service',
      deliveryInterfaces: ['ucp', 'skill', 'web'],
      supportsSettlement: true
    })

    const tags = mergePublishTaxonomyTags(['salon', 'appointments'], {
      category: 'service',
      subtype: 'booking',
      deliveryInterfaces: ['ucp', 'skill', 'web']
    })
    expect(stripPublishTaxonomyTags(tags)).toEqual(['salon', 'appointments'])

    // Server strips unknown metadata fields, so tags alone must reconstruct the exact taxonomy.
    const resolvedFromTags = resolvePublishTaxonomy({
      resource_kind: 'service',
      tags
    })
    expect(resolvedFromTags).toMatchObject({
      category: 'service',
      subtype: 'booking',
      wireKind: 'service',
      deliveryInterfaces: ['ucp', 'skill', 'web'],
      supportsSettlement: true
    })
  })

  it('resolves legacy resource kinds with backward-compatible defaults including legacy database', () => {
    expect(resolvePublishTaxonomy({ resource_kind: 'database' })).toMatchObject({
      category: 'service',
      subtype: 'skill_mcp',
      wireKind: 'bot_capability',
      deliveryInterfaces: ['mcp', 'ucp'],
      capabilities: ['com.knotport.mcp', 'dev.ucp.shopping.checkout', 'dev.ucp.shopping.order'],
      supportsSettlement: true
    })

    expect(resolvePublishTaxonomy({ resource_kind: 'website' })).toMatchObject({
      category: 'content',
      subtype: 'page',
      wireKind: 'website',
      deliveryInterfaces: [],
      supportsSettlement: false
    })

    expect(resolvePublishTaxonomy({ resource_kind: 'document_collection' })).toMatchObject({
      category: 'content',
      subtype: 'docs',
      wireKind: 'document_collection',
      deliveryInterfaces: [],
      supportsSettlement: false
    })

    expect(resolvePublishTaxonomy({ resource_kind: 'service' })).toMatchObject({
      category: 'service',
      subtype: 'store',
      wireKind: 'service',
      deliveryInterfaces: ['ucp', 'mcp', 'skill'],
      supportsSettlement: true
    })

    expect(resolvePublishTaxonomy({ resource_kind: 'bot_capability' })).toMatchObject({
      category: 'service',
      subtype: 'skill_mcp',
      wireKind: 'bot_capability',
      deliveryInterfaces: ['skill', 'mcp'],
      supportsSettlement: true
    })
  })

  it('normalizes CLI category, subtype aliases, and delivery interfaces', () => {
    expect(normalizePublishCategoryInput('content')).toBe('content')
    expect(normalizePublishCategoryInput('Services')).toBe('service')
    expect(normalizePublishCategoryInput('database')).toBeNull()

    expect(normalizePublishTypeInput('website')).toEqual({ category: 'content', subtype: 'page' })
    expect(normalizePublishTypeInput('document_collection')).toEqual({
      category: 'content',
      subtype: 'docs'
    })
    expect(normalizePublishTypeInput('database')).toEqual({
      category: 'service',
      subtype: 'skill_mcp',
      defaultInterfaces: ['mcp', 'ucp']
    })
    expect(normalizePublishTypeInput('bot_capability')).toEqual({
      category: 'service',
      subtype: 'skill_mcp'
    })

    expect(parseDeliveryInterfacesInput('skill,mcp,ucp,web')).toEqual([
      'skill',
      'mcp',
      'ucp',
      'web'
    ])
    expect(parseDeliveryInterfacesInput('skill,unknown')).toBeNull()
  })
})
