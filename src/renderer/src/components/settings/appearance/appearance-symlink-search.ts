import type { SettingsSearchEntry } from '../search/settings-search'
import { translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'
import { translateSearchKeyword } from '../search/settings-search-keywords'

export const getFollowSymlinkedDirectoriesEntry = (
  t: Translate = translate
): SettingsSearchEntry => ({
  title: t('settings.followSymlinkedDirectories', 'Follow symlinked directories'),
  description: t(
    'settings.followSymlinkedDirectoriesDescription',
    'Search linked folders in Quick Open and expand local linked folders in File Explorer.'
  ),
  keywords: [
    ...translateSearchKeyword(
      'settings.followSymlinkedDirectoriesKeywords.symlink',
      'symlink',
      undefined,
      t
    ),
    ...translateSearchKeyword(
      'settings.followSymlinkedDirectoriesKeywords.linkedFolder',
      'linked folder',
      undefined,
      t
    ),
    ...translateSearchKeyword(
      'settings.followSymlinkedDirectoriesKeywords.quickOpen',
      'quick open',
      undefined,
      t
    ),
    ...translateSearchKeyword(
      'settings.followSymlinkedDirectoriesKeywords.fileExplorer',
      'file explorer',
      undefined,
      t
    )
  ]
})
