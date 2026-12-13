// Parses and validates Content vs Service CLI flags (--category, --type, --interfaces)
// and resolves canonical wire kind, metadata, and tags.
import {
  buildPublishTaxonomyMetadata,
  getDefaultDeliveryInterfaces,
  getDefaultSubtypeForCategory,
  inferPublishTargetFromPath,
  mapPublishTargetToWireKind,
  mergePublishTaxonomyTags,
  normalizePublishCategoryInput,
  normalizePublishTypeInput,
  parseDeliveryInterfacesInput,
  type CanonicalPublishWireKind,
  type PublishCategory,
  type PublishSubtype,
  type PublishTaxonomyMetadata,
  type ServiceDeliveryInterface
} from '../../shared/ucp/publish-taxonomy'
import type { HandlerContext } from '../dispatch/dispatch'
import { RuntimeClientError } from '../runtime/connection/types'
import { parseTags, stringFlag } from './network-format'

export type ResolvedCliPublishTaxonomy = {
  category: PublishCategory
  subtype: PublishSubtype
  wireKind: CanonicalPublishWireKind
  deliveryInterfaces: ServiceDeliveryInterface[]
  metadata: PublishTaxonomyMetadata
  tags: string[]
}

export function resolveCliPublishTaxonomy(
  ctx: HandlerContext,
  options: { resolvedLocalPath?: string; hasInlineContent: boolean }
): ResolvedCliPublishTaxonomy {
  const rawCategory = stringFlag(ctx, 'category')
  const explicitCategory = rawCategory ? normalizePublishCategoryInput(rawCategory) : null
  if (rawCategory && !explicitCategory) {
    throw new RuntimeClientError(
      'invalid_argument',
      `Invalid --category "${rawCategory}": expected content or service.`
    )
  }

  const rawType = stringFlag(ctx, 'type') ?? stringFlag(ctx, 'kind')
  const parsedType = rawType ? normalizePublishTypeInput(rawType) : null
  if (rawType && !parsedType) {
    throw new RuntimeClientError(
      'invalid_argument',
      `Invalid --type/--kind "${rawType}": expected page, docs, files, store, booking, saas_api, or skill_mcp.`
    )
  }

  if (explicitCategory && parsedType && explicitCategory !== parsedType.category) {
    throw new RuntimeClientError(
      'invalid_argument',
      `Type "${rawType}" belongs to category "${parsedType.category}", not "${explicitCategory}".`
    )
  }

  const rawInterfaces = stringFlag(ctx, 'interfaces')
  const explicitInterfaces = rawInterfaces ? parseDeliveryInterfacesInput(rawInterfaces) : null
  if (rawInterfaces && !explicitInterfaces) {
    throw new RuntimeClientError(
      'invalid_argument',
      `Invalid --interfaces "${rawInterfaces}": expected comma-separated values from skill, mcp, ucp, web.`
    )
  }

  const inferred = options.resolvedLocalPath
    ? inferPublishTargetFromPath(options.resolvedLocalPath)
    : null
  const category: PublishCategory =
    parsedType?.category ??
    explicitCategory ??
    (options.hasInlineContent ? 'content' : (inferred?.category ?? 'content'))
  const subtype: PublishSubtype =
    parsedType?.subtype ??
    (explicitCategory
      ? inferred && inferred.category === explicitCategory
        ? inferred.subtype
        : getDefaultSubtypeForCategory(explicitCategory)
      : options.hasInlineContent
        ? 'docs'
        : (inferred?.subtype ?? 'docs'))

  if (category === 'content' && explicitInterfaces) {
    throw new RuntimeClientError(
      'invalid_argument',
      'Flag --interfaces is only supported for service resources (not content).'
    )
  }

  const deliveryInterfaces: ServiceDeliveryInterface[] =
    category === 'content'
      ? []
      : (explicitInterfaces ??
        parsedType?.defaultInterfaces ??
        (!parsedType && !explicitCategory && inferred && inferred.category === 'service'
          ? inferred.deliveryInterfaces
          : getDefaultDeliveryInterfaces('service', subtype)))

  const wireKind = mapPublishTargetToWireKind(category, subtype)
  const metadata = buildPublishTaxonomyMetadata({ category, subtype, deliveryInterfaces })
  const tags = mergePublishTaxonomyTags(parseTags(stringFlag(ctx, 'tags')), {
    category,
    subtype,
    deliveryInterfaces: metadata.deliveryInterfaces
  })

  return { category, subtype, wireKind, deliveryInterfaces, metadata, tags }
}
