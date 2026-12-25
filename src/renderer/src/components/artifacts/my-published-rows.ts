// My published lists, in one place and newest first: Network resources, saved share links, and,
// read-only, the HTML artifacts and Skill packages this account has shared.
import type { ArtifactListItem } from '../../../../shared/artifacts/artifacts'
import type { SkillCloudOwnedShare } from '../../../../shared/skills/sharing/skill-cloud-contract'
import {
  resolvePublishTaxonomy,
  type PublishSubtype
} from '../../../../shared/ucp/publish-taxonomy'
import type { NetworkResource } from '../../../../shared/ucp/ucp-wire'
import {
  getExternalProviderLabel,
  type ExternalArtifactLink,
  type ExternalArtifactLinkProvider
} from './external-artifact-links'

export type MyFilterKind =
  | 'all'
  | 'content'
  | 'service'
  | 'artifact'
  | 'skill'
  | ExternalArtifactLinkProvider

export type MyPublishedRow =
  | { kind: 'resource'; key: string; sortMs: number; resource: NetworkResource }
  | { kind: 'external'; key: string; sortMs: number; link: ExternalArtifactLink }
  | { kind: 'artifact'; key: string; sortMs: number; item: ArtifactListItem }
  | { kind: 'skill'; key: string; sortMs: number; share: SkillCloudOwnedShare }

export type MyPublishedSources = {
  resources: readonly NetworkResource[]
  externalLinks: readonly ExternalArtifactLink[]
  artifacts?: readonly ArtifactListItem[]
  skillShares?: readonly SkillCloudOwnedShare[]
}

const time = (value: string | null | undefined): number => Date.parse(value ?? '') || 0

export function buildMyPublishedRows(sources: MyPublishedSources): MyPublishedRow[] {
  return [
    ...sources.resources.map((resource): MyPublishedRow => ({
      kind: 'resource',
      key: `res:${resource.resource_id}`,
      sortMs: time(resource.updated_at ?? resource.published_at ?? resource.created_at),
      resource
    })),
    ...sources.externalLinks.map((link): MyPublishedRow => ({
      kind: 'external',
      key: `ext:${link.id}`,
      sortMs: time(link.createdAt),
      link
    })),
    ...(sources.artifacts ?? [])
      .filter((item) => item.artifact.deletedAt === null)
      .map((item): MyPublishedRow => ({
        kind: 'artifact',
        key: `art:${item.artifact.slug}`,
        sortMs: time(item.artifact.updatedAt),
        item
      })),
    ...(sources.skillShares ?? []).map((share): MyPublishedRow => ({
      kind: 'skill',
      key: `skill:${share.id}`,
      sortMs: time(share.createdAt),
      share
    }))
  ].sort((a, b) => b.sortMs - a.sortMs)
}

function searchText(row: MyPublishedRow): string[] {
  switch (row.kind) {
    case 'resource': {
      const r = row.resource
      return [r.title, r.summary, r.resource_slug, r.canonical_uri ?? '', r.custom_domain ?? '']
    }
    case 'external':
      return [
        row.link.title,
        row.link.url,
        row.link.summary,
        getExternalProviderLabel(row.link.provider)
      ]
    case 'artifact':
      return [
        row.item.artifact.title ?? '',
        row.item.artifact.originalFileName ?? '',
        row.item.shareUrl
      ]
    case 'skill':
      return [row.share.name, row.share.description, row.share.url]
  }
}

function matchesKind(
  row: MyPublishedRow,
  filter: MyFilterKind,
  subtype: PublishSubtype | null
): boolean {
  if (filter === 'all') {
    return true
  }
  if (filter === 'content' || filter === 'service') {
    if (row.kind !== 'resource') {
      return false
    }
    const taxonomy = resolvePublishTaxonomy(row.resource)
    return taxonomy.category === filter && (!subtype || taxonomy.subtype === subtype)
  }
  if (filter === 'artifact' || filter === 'skill') {
    return row.kind === filter
  }
  return row.kind === 'external' && row.link.provider === filter
}

export function filterMyPublishedRows(
  rows: readonly MyPublishedRow[],
  filter: MyFilterKind,
  subtype: PublishSubtype | null,
  query: string
): MyPublishedRow[] {
  const q = query.trim().toLowerCase()
  return rows.filter(
    (row) =>
      matchesKind(row, filter, subtype) &&
      (!q || searchText(row).some((text) => text.toLowerCase().includes(q)))
  )
}
