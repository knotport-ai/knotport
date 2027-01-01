import { translate } from '@/i18n/i18n'
import { createLocalizedCatalog } from '@/i18n/localized-catalog'
import { translateSearchKeyword } from '../search/settings-search-keywords'

export const getMyRhythmSearchEntries = createLocalizedCatalog(() => [
  {
    title: translate('settings.rhythm.holding', 'Hold alerts while I sleep'),
    description: translate(
      'settings.rhythm.search.holding',
      'Alerts that come at night wait for one card.'
    ),
    keywords: [
      ...translateSearchKeyword('settings.rhythm.search.sleep', 'sleep'),
      ...translateSearchKeyword('settings.rhythm.search.night', 'night'),
      ...translateSearchKeyword('settings.rhythm.search.quietHours', 'quiet hours'),
      ...translateSearchKeyword('settings.rhythm.search.notifications', 'notifications')
    ]
  },
  {
    title: translate('settings.rhythm.doNotDisturb', 'Do Not Disturb'),
    description: translate('settings.rhythm.search.doNotDisturb', 'Quiet for two hours.'),
    keywords: [
      ...translateSearchKeyword('settings.rhythm.search.mute', 'mute'),
      ...translateSearchKeyword('settings.rhythm.search.pause', 'pause alerts')
    ]
  },
  {
    title: translate('settings.rhythm.learning', 'Learn my rhythm'),
    description: translate(
      'settings.rhythm.search.learning',
      'What this computer learns of your day, and how to delete it.'
    ),
    keywords: [
      ...translateSearchKeyword('settings.rhythm.search.privacy', 'privacy'),
      ...translateSearchKeyword('settings.rhythm.search.forget', 'forget'),
      ...translateSearchKeyword('settings.rhythm.search.presence', 'idle')
    ]
  }
])
