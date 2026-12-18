// Core types, defaults, wire-kind mapping, UCP capability derivation, and path inference
// for the unified Content vs Service publish taxonomy.
import type { ResourceKind } from './ucp-wire'

export type PublishCategory = 'content' | 'service'
export type ContentSubtype = 'page' | 'docs' | 'files'
export type ServiceSubtype = 'store' | 'booking' | 'saas_api' | 'skill_mcp'
export type PublishSubtype = ContentSubtype | ServiceSubtype
export type ServiceDeliveryInterface = 'skill' | 'mcp' | 'ucp' | 'web'
export type CanonicalPublishWireKind = Exclude<ResourceKind, 'database'>

export const PUBLISH_CATEGORIES: readonly PublishCategory[] = ['content', 'service'] as const
export const CONTENT_SUBTYPES: readonly ContentSubtype[] = ['page', 'docs', 'files'] as const
export const SERVICE_SUBTYPES: readonly ServiceSubtype[] = [
  'store',
  'booking',
  'saas_api',
  'skill_mcp'
] as const
export const PUBLISH_SUBTYPES: readonly PublishSubtype[] = [
  ...CONTENT_SUBTYPES,
  ...SERVICE_SUBTYPES
] as const
export const SERVICE_DELIVERY_INTERFACES: readonly ServiceDeliveryInterface[] = [
  'skill',
  'mcp',
  'ucp',
  'web'
] as const

const PAGE_EXTENSIONS = new Set(['.html', '.htm'])
const DOCS_EXTENSIONS = new Set(['.md', '.markdown', '.txt', '.mdx'])
const PRIVATE_BACKING_DB_EXTENSIONS = new Set(['.sqlite', '.db', '.sqlite3', '.duckdb'])

export type PublishTaxonomyMetadata = {
  publishCategory: PublishCategory
  contentSubtype?: ContentSubtype
  serviceType?: ServiceSubtype
  deliveryInterfaces: ServiceDeliveryInterface[]
  capabilities: string[]
}

export type ResolvedPublishTaxonomy = {
  category: PublishCategory
  subtype: PublishSubtype
  wireKind: CanonicalPublishWireKind
  deliveryInterfaces: ServiceDeliveryInterface[]
  capabilities: string[]
  supportsSettlement: boolean
}

export type InferredPublishTarget = {
  category: PublishCategory
  subtype: PublishSubtype
  wireKind: CanonicalPublishWireKind
  deliveryInterfaces: ServiceDeliveryInterface[]
  isPrivateBackingData: boolean
}

export type PublishTaxonomyInput = {
  category: PublishCategory
  subtype: PublishSubtype
  deliveryInterfaces?: readonly ServiceDeliveryInterface[]
}

export type PublishTaxonomyReadableResource = {
  resource_kind: ResourceKind
  metadata?: Record<string, unknown> | null
  tags?: readonly string[] | null
  capabilities?: readonly string[] | null
}

export function isPublishCategory(value: unknown): value is PublishCategory {
  return value === 'content' || value === 'service'
}

export function isContentSubtype(value: unknown): value is ContentSubtype {
  return value === 'page' || value === 'docs' || value === 'files'
}

export function isServiceSubtype(value: unknown): value is ServiceSubtype {
  return value === 'store' || value === 'booking' || value === 'saas_api' || value === 'skill_mcp'
}

export function isPublishSubtype(value: unknown): value is PublishSubtype {
  return isContentSubtype(value) || isServiceSubtype(value)
}

export function isServiceDeliveryInterface(value: unknown): value is ServiceDeliveryInterface {
  return value === 'skill' || value === 'mcp' || value === 'ucp' || value === 'web'
}

export function getCategoryForSubtype(subtype: PublishSubtype): PublishCategory {
  return isContentSubtype(subtype) ? 'content' : 'service'
}

export function getDefaultSubtypeForCategory(category: PublishCategory): PublishSubtype {
  return category === 'content' ? 'docs' : 'store'
}

export function getDefaultDeliveryInterfaces(
  category: PublishCategory,
  subtype: PublishSubtype
): ServiceDeliveryInterface[] {
  if (category === 'content') {
    return []
  }
  return subtype === 'skill_mcp' ? ['skill', 'mcp'] : ['ucp', 'mcp', 'skill']
}

export function normalizeDeliveryInterfaces(
  category: PublishCategory,
  subtype: PublishSubtype,
  interfaces?: readonly ServiceDeliveryInterface[]
): ServiceDeliveryInterface[] {
  if (category === 'content') {
    return []
  }
  const seen = new Set<ServiceDeliveryInterface>()
  const normalized: ServiceDeliveryInterface[] = []
  for (const item of interfaces ?? []) {
    if (isServiceDeliveryInterface(item) && !seen.has(item)) {
      seen.add(item)
      normalized.push(item)
    }
  }
  return normalized.length > 0 ? normalized : getDefaultDeliveryInterfaces(category, subtype)
}

export function mapPublishTargetToWireKind(
  category: PublishCategory,
  subtype: PublishSubtype
): CanonicalPublishWireKind {
  if (category === 'content') {
    return subtype === 'page' ? 'website' : 'document_collection'
  }
  return subtype === 'skill_mcp' ? 'bot_capability' : 'service'
}

export function deriveUcpCapabilitiesForPublish(
  category: PublishCategory,
  subtype: PublishSubtype,
  deliveryInterfaces: readonly ServiceDeliveryInterface[] = []
): string[] {
  if (category === 'content') {
    return []
  }
  const normalized = normalizeDeliveryInterfaces(category, subtype, deliveryInterfaces)
  const has = (iface: ServiceDeliveryInterface): boolean => normalized.includes(iface)
  const caps: string[] = []
  const add = (cap: string): void => {
    if (!caps.includes(cap)) {
      caps.push(cap)
    }
  }

  switch (subtype) {
    case 'store':
      add('dev.ucp.shopping.catalog')
      add('dev.ucp.shopping.cart')
      add('dev.ucp.shopping.checkout')
      add('dev.ucp.shopping.order')
      add('dev.ucp.shopping.fulfillment')
      add('com.knotport.negotiation')
      if (has('mcp')) {
        add('com.knotport.mcp')
      }
      if (has('skill')) {
        add('com.knotport.skill')
      }
      break
    case 'booking':
      add('dev.ucp.shopping.catalog')
      add('dev.ucp.shopping.checkout')
      add('dev.ucp.shopping.order')
      add('com.knotport.negotiation')
      if (has('mcp')) {
        add('com.knotport.mcp')
      }
      if (has('skill')) {
        add('com.knotport.skill')
      }
      break
    case 'saas_api':
      add('dev.ucp.shopping.catalog')
      add('dev.ucp.shopping.checkout')
      add('dev.ucp.shopping.order')
      add('dev.ucp.identity')
      if (has('mcp')) {
        add('com.knotport.mcp')
      }
      if (has('skill')) {
        add('com.knotport.skill')
      }
      break
    case 'skill_mcp':
      if (has('skill')) {
        add('com.knotport.skill')
      }
      if (has('mcp')) {
        add('com.knotport.mcp')
      }
      if (has('ucp')) {
        add('dev.ucp.shopping.checkout')
        add('dev.ucp.shopping.order')
      }
      break
    case 'docs':
    case 'files':
    case 'page':
      break
  }

  return caps
}

function extractBasename(filePath: string): string {
  const normalized = filePath.trim().replace(/[\\/]+$/, '')
  return normalized ? (normalized.split(/[\\/]/).at(-1) ?? '') : ''
}

function extractExtension(fileName: string): string {
  const dotIndex = fileName.lastIndexOf('.')
  return dotIndex <= 0 ? '' : fileName.slice(dotIndex).toLowerCase()
}

export function isPrivateBackingDataPath(filePath: string): boolean {
  const base = extractBasename(filePath)
  return Boolean(base) && PRIVATE_BACKING_DB_EXTENSIONS.has(extractExtension(base))
}

/** Infers the unified Content vs Service publish target from a local file or folder path. */
export function inferPublishTargetFromPath(filePath: string): InferredPublishTarget {
  const base = extractBasename(filePath)
  if (base.toLowerCase() === 'skill.md') {
    return {
      category: 'service',
      subtype: 'skill_mcp',
      wireKind: 'bot_capability',
      deliveryInterfaces: ['skill'],
      isPrivateBackingData: false
    }
  }
  const ext = extractExtension(base)
  if (PAGE_EXTENSIONS.has(ext)) {
    return {
      category: 'content',
      subtype: 'page',
      wireKind: 'website',
      deliveryInterfaces: [],
      isPrivateBackingData: false
    }
  }
  if (DOCS_EXTENSIONS.has(ext)) {
    return {
      category: 'content',
      subtype: 'docs',
      wireKind: 'document_collection',
      deliveryInterfaces: [],
      isPrivateBackingData: false
    }
  }
  if (PRIVATE_BACKING_DB_EXTENSIONS.has(ext)) {
    return {
      category: 'service',
      subtype: 'store',
      wireKind: 'service',
      deliveryInterfaces: ['ucp', 'mcp', 'skill'],
      isPrivateBackingData: true
    }
  }
  return {
    category: 'content',
    subtype: 'files',
    wireKind: 'document_collection',
    deliveryInterfaces: [],
    isPrivateBackingData: false
  }
}
