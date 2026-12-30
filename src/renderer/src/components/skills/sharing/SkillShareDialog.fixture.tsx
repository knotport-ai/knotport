// Sharing a skill, with a fake host that answers when the browser test says so.
// tests/component-fixtures/late-answers.spec.ts looks for every part of it in very short windows.
import { defineFixture } from '../../../component-fixtures/component-fixture'
import { nextAnswer } from '../../../component-fixtures/fixture-answers'
import type { DiscoveredSkill } from '../../../../../shared/skills/discovery/skills'
import {
  SKILL_SHARE_NAME_TAKEN_ERROR,
  type SkillSharePreview,
  type SkillSharePublishOperation
} from '../../../../../shared/skills/sharing/skill-sharing-contract'
import { stubApi } from '../../settings/settings-async-page-fixtures'
import { SkillShareDialog } from './SkillShareDialog'

const noop = (): void => {}
const LONG_NAME = Array.from({ length: 40 }, (_, index) => `release-checklist-${index + 1}`).join(
  '-'
)

const skill: DiscoveredSkill = {
  id: 'skill-release',
  name: LONG_NAME,
  description: 'Steps for a release.',
  providers: ['claude'],
  sourceKind: 'home',
  sourceLabel: 'Personal',
  rootPath: '/home/dev/.claude/skills',
  directoryPath: '/home/dev/.claude/skills/release',
  skillFilePath: '/home/dev/.claude/skills/release/SKILL.md',
  installed: true,
  updatedAt: null
}

const preview: SkillSharePreview = {
  preparationId: 'preparation',
  packageId: 'package',
  versionId: 'version',
  name: 'release-checklist',
  description: 'Steps for a release, from the first check to the last note.',
  packageDigest: 'a'.repeat(64),
  archiveSha256: 'b'.repeat(64),
  fileCount: 4,
  totalBytes: 48_000,
  compressedBytes: 12_000,
  scriptPaths: ['scripts/check.sh'],
  executablePaths: [],
  expiresAt: '2026-12-21T00:00:00.000Z'
}

export const shareSkill = defineFixture({
  width: 640,
  setup: () => {
    stubApi('skills', {
      listManagedInstalls: async () => ({ status: 'ok', value: [] }),
      prepareShare: nextAnswer<SkillSharePreview>({
        prepared: preview,
        'name-taken': new Error(SKILL_SHARE_NAME_TAKEN_ERROR)
      }),
      publishShare: nextAnswer<SkillSharePublishOperation>({
        refused: { status: 'reconnect-required' },
        dropped: new Error('offline')
      }),
      cancelShare: async () => undefined,
      releaseShare: async () => undefined,
      onShareProgress: () => noop
    })
    stubApi('knotportProfiles', { authStatus: async () => ({ state: 'connected' }) })
  },
  render: () => <SkillShareDialog skill={skill} open onOpenChange={noop} />
})
