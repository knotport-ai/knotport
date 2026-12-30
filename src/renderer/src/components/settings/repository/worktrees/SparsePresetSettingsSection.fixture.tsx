// One project's sparse presets on the late-loading page tests/component-fixtures/settings-sparse-presets.spec.ts
// measures: the read answers with none or with two, unless the spec holds or refuses it.
import type { Repo } from '../../../../../../shared/repository/repo-types'
import type { SparsePreset } from '../../../../../../shared/worktree/create-types'
import { applyAddressLanguage } from '../../../../component-fixtures/fixture-address-language'
import { page, stubApi } from '../../settings-async-page-fixtures'
import { SparsePresetSettingsSection } from './SparsePresetSettingsSection'

const REPO: Repo = {
  id: 'fixture-website',
  path: '/home/fixture/website',
  displayName: 'website',
  badgeColor: '',
  addedAt: 1
}

const PRESETS: SparsePreset[] = [
  {
    id: 'docs',
    repoId: REPO.id,
    name: 'Docs only',
    directories: ['docs', 'site/content'],
    createdAt: 1,
    updatedAt: 1
  },
  {
    id: 'web',
    repoId: REPO.id,
    name: 'Web app',
    directories: ['apps/web', 'packages/ui'],
    createdAt: 2,
    updatedAt: 2
  }
]

function presetsPage(presets: SparsePreset[]) {
  return page(
    () => <SparsePresetSettingsSection repoId={REPO.id} />,
    () => {
      stubApi('sparsePresets', { list: async () => presets })
      applyAddressLanguage()
    },
    { repos: [REPO] }
  )
}

export const none = presetsPage([])

export const two = presetsPage(PRESETS)
