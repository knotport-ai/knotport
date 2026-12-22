import { createLocalizedCatalog } from '@/i18n/localized-catalog'
import { translate } from '@/i18n/i18n'
import { translateSearchKeyword } from '../../search/settings-search-keywords'

export const getKnotportAccountSettingsSearchEntries = createLocalizedCatalog(() => [
  {
    title: translate('auto.components.settings.knotportAccount.account', 'Knotport account'),
    description: translate(
      'auto.components.settings.knotportAccount.searchDescription',
      'Sign in or out of the account used by Artifacts and Knotport Gateway.'
    ),
    keywords: [
      ...translateSearchKeyword(
        'auto.components.settings.knotportAccount.keywordAccount',
        'account'
      ),
      ...translateSearchKeyword('auto.components.settings.knotportAccount.keywordLogin', 'login'),
      ...translateSearchKeyword('auto.components.settings.knotportAccount.keywordLogout', 'logout'),
      ...translateSearchKeyword(
        'auto.components.settings.knotportAccount.keywordSignIn',
        'sign in'
      ),
      ...translateSearchKeyword(
        'auto.components.settings.knotportAccount.keywordSignOut',
        'sign out'
      ),
      ...translateSearchKeyword('auto.components.settings.knotportAccount.keywordRelay', 'relay'),
      ...translateSearchKeyword('auto.components.settings.knotportAccount.keywordCloud', 'cloud')
    ]
  },
  {
    title: translate('settings.profileCard.sectionTitle', 'Profile Card'),
    description: translate(
      'settings.profileCard.searchDescription',
      'Scan local agent markdown files (AGENTS.md, CLAUDE.md, SOUL.md, MEMORY.md) to build your Knotport Profile Card.'
    ),
    sectionId: 'knotport-account-profile-card',
    keywords: [
      ...translateSearchKeyword('settings.profileCard.keywordProfileCard', 'profile card'),
      ...translateSearchKeyword('settings.profileCard.keywordMyCard', 'my card'),
      ...translateSearchKeyword('settings.profileCard.keywordMarkdown', 'markdown'),
      ...translateSearchKeyword('settings.profileCard.keywordAgentFiles', 'agent files'),
      ...translateSearchKeyword('settings.profileCard.keywordWorkingStyle', 'working style'),
      ...translateSearchKeyword('settings.profileCard.keywordFocusAreas', 'focus areas'),
      ...translateSearchKeyword('settings.profileCard.keywordAgentsMd', 'AGENTS.md'),
      ...translateSearchKeyword('settings.profileCard.keywordClaudeMd', 'CLAUDE.md'),
      ...translateSearchKeyword('settings.profileCard.keywordSoulMd', 'SOUL.md'),
      ...translateSearchKeyword('settings.profileCard.keywordMemoryMd', 'MEMORY.md')
    ]
  }
])
