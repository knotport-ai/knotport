import { describe, expect, it } from 'vitest'
import type { ArtifactListItem } from '../../../../shared/artifacts/artifacts'
import type { SkillCloudOwnedShare } from '../../../../shared/skills/sharing/skill-cloud-contract'
import type { NetworkResource } from '../../../../shared/ucp/ucp-wire'
import { buildMyPublishedRows, filterMyPublishedRows } from './my-published-rows'

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a partial row with only the fields the aggregate reads.
const resource = {
  resource_id: 'res_1',
  resource_slug: 'menu',
  title: 'Menu',
  summary: 'Weekly menu',
  tags: ['kp:cat:content', 'kp:type:docs'],
  updated_at: '2026-12-01T00:00:00Z'
} as unknown as NetworkResource

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a partial row with only the fields the aggregate reads.
const artifact = {
  artifact: {
    slug: 'a1',
    title: 'Launch notes',
    originalFileName: 'notes.md',
    updatedAt: '2026-12-03T00:00:00Z',
    deletedAt: null
  },
  shareUrl: 'https://artifacts.knotport.test/a1'
} as unknown as ArtifactListItem

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a partial row with only the fields the aggregate reads.
const deletedArtifact = {
  artifact: { ...artifact.artifact, slug: 'gone', deletedAt: '2026-12-04T00:00:00Z' },
  shareUrl: 'https://artifacts.knotport.test/gone'
} as unknown as ArtifactListItem

const skill: SkillCloudOwnedShare = {
  id: 'share_1',
  url: 'https://skills.knotport.test/s/1',
  packageId: 'pkg_1',
  name: 'Release checklist',
  description: 'Steps',
  createdAt: '2026-12-02T00:00:00Z'
}

describe('my published rows', () => {
  const rows = buildMyPublishedRows({
    resources: [resource],
    externalLinks: [],
    artifacts: [artifact, deletedArtifact],
    skillShares: [skill]
  })

  it('merges every source newest first and drops deleted artifacts', () => {
    expect(rows.map((row) => row.key)).toEqual(['art:a1', 'skill:share_1', 'res:res_1'])
  })

  it('filters by source and by text', () => {
    expect(filterMyPublishedRows(rows, 'artifact', null, '').map((row) => row.key)).toEqual([
      'art:a1'
    ])
    expect(filterMyPublishedRows(rows, 'skill', null, '').map((row) => row.key)).toEqual([
      'skill:share_1'
    ])
    expect(filterMyPublishedRows(rows, 'content', 'docs', '').map((row) => row.key)).toEqual([
      'res:res_1'
    ])
    expect(filterMyPublishedRows(rows, 'all', null, 'checklist').map((row) => row.key)).toEqual([
      'skill:share_1'
    ])
  })
})
