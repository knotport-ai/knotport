// CLI and user input alias normalization for Content vs Service publish taxonomy.
import {
  isServiceDeliveryInterface,
  type PublishCategory,
  type PublishSubtype,
  type ServiceDeliveryInterface
} from './publish-taxonomy-types'

export function normalizePublishCategoryInput(raw: string): PublishCategory | null {
  const value = raw.trim().toLowerCase()
  if (value === 'content') {
    return 'content'
  }
  if (value === 'service' || value === 'services') {
    return 'service'
  }
  return null
}

export type NormalizedPublishTypeInput = {
  category: PublishCategory
  subtype: PublishSubtype
  defaultInterfaces?: ServiceDeliveryInterface[]
}

const PUBLISH_TYPE_ALIASES: Record<string, NormalizedPublishTypeInput> = {
  page: { category: 'content', subtype: 'page' },
  site: { category: 'content', subtype: 'page' },
  website: { category: 'content', subtype: 'page' },
  web: { category: 'content', subtype: 'page' },
  html: { category: 'content', subtype: 'page' },
  landing: { category: 'content', subtype: 'page' },
  docs: { category: 'content', subtype: 'docs' },
  doc: { category: 'content', subtype: 'docs' },
  document: { category: 'content', subtype: 'docs' },
  documents: { category: 'content', subtype: 'docs' },
  document_collection: { category: 'content', subtype: 'docs' },
  knowledge: { category: 'content', subtype: 'docs' },
  markdown: { category: 'content', subtype: 'docs' },
  md: { category: 'content', subtype: 'docs' },
  note: { category: 'content', subtype: 'docs' },
  notes: { category: 'content', subtype: 'docs' },
  files: { category: 'content', subtype: 'files' },
  file: { category: 'content', subtype: 'files' },
  media: { category: 'content', subtype: 'files' },
  asset: { category: 'content', subtype: 'files' },
  assets: { category: 'content', subtype: 'files' },
  artifact: { category: 'content', subtype: 'files' },
  dataset: { category: 'content', subtype: 'files' },
  store: { category: 'service', subtype: 'store' },
  commerce: { category: 'service', subtype: 'store' },
  shop: { category: 'service', subtype: 'store' },
  store_db: { category: 'service', subtype: 'store' },
  service: { category: 'service', subtype: 'store' },
  booking: { category: 'service', subtype: 'booking' },
  appointment: { category: 'service', subtype: 'booking' },
  appointments: { category: 'service', subtype: 'booking' },
  reservation: { category: 'service', subtype: 'booking' },
  reservations: { category: 'service', subtype: 'booking' },
  saas_api: { category: 'service', subtype: 'saas_api' },
  saas: { category: 'service', subtype: 'saas_api' },
  api: { category: 'service', subtype: 'saas_api' },
  subscription: { category: 'service', subtype: 'saas_api' },
  tool_service: { category: 'service', subtype: 'saas_api' },
  tool: { category: 'service', subtype: 'saas_api' },
  skill_mcp: { category: 'service', subtype: 'skill_mcp' },
  skill: { category: 'service', subtype: 'skill_mcp' },
  mcp: { category: 'service', subtype: 'skill_mcp' },
  bot_capability: { category: 'service', subtype: 'skill_mcp' },
  database: { category: 'service', subtype: 'skill_mcp', defaultInterfaces: ['mcp', 'ucp'] },
  db: { category: 'service', subtype: 'skill_mcp', defaultInterfaces: ['mcp', 'ucp'] }
}

/** Normalizes CLI/UI type inputs (including legacy aliases) into unified Content/Service subtypes. */
export function normalizePublishTypeInput(raw: string): NormalizedPublishTypeInput | null {
  return PUBLISH_TYPE_ALIASES[raw.trim().toLowerCase()] ?? null
}

export function parseDeliveryInterfacesInput(raw: string): ServiceDeliveryInterface[] | null {
  const parts = raw
    .split(',')
    .map((part) => part.trim().toLowerCase())
    .filter(Boolean)
  if (parts.length === 0) {
    return null
  }
  const out: ServiceDeliveryInterface[] = []
  for (const part of parts) {
    if (!isServiceDeliveryInterface(part)) {
      return null
    }
    if (!out.includes(part)) {
      out.push(part)
    }
  }
  return out
}
