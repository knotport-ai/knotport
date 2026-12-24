import type { SettingsSearchEntry } from '../search/settings-search'
import { createLocalizedCatalog } from '@/i18n/localized-catalog'
import { translate } from '@/i18n/i18n'
import { translateSearchKeyword } from '../search/settings-search-keywords'

export const CARD_EXIT_MOTION_SETTING_ID = 'card-exit-motion'

export const getCardExitMotionEntries = createLocalizedCatalog((): SettingsSearchEntry[] => [
  {
    title: translate('settings.appearance.cardExitMotion.title', 'Card exit motion'),
    description: translate(
      'settings.appearance.cardExitMotion.description',
      'How a task card or item leaves its list when you close it. Done peels it away like a sticker. Reduce motion in your system settings always uses a short fade.'
    ),
    keywords: [
      ...translateSearchKeyword(
        'settings.appearance.cardExitMotion.keywords.animation',
        'animation'
      ),
      ...translateSearchKeyword('settings.appearance.cardExitMotion.keywords.motion', 'motion'),
      ...translateSearchKeyword('settings.appearance.cardExitMotion.keywords.done', 'done'),
      ...translateSearchKeyword('settings.appearance.cardExitMotion.keywords.peel', 'peel')
    ],
    targetSectionId: CARD_EXIT_MOTION_SETTING_ID
  },
  {
    title: translate('settings.appearance.cardExitMotion.cancelEffect.title', 'Cancel effect'),
    description: translate(
      'settings.appearance.cardExitMotion.cancelEffect.description',
      'Plays when you cancel or dismiss a card.'
    ),
    keywords: [
      ...translateSearchKeyword('settings.appearance.cardExitMotion.keywords.cancel', 'cancel'),
      ...translateSearchKeyword('settings.appearance.cardExitMotion.cancelEffect.burn', 'Burn'),
      ...translateSearchKeyword('settings.appearance.cardExitMotion.cancelEffect.plume', 'Plume'),
      ...translateSearchKeyword('settings.appearance.cardExitMotion.cancelEffect.blocks', 'Blocks')
    ],
    targetSectionId: CARD_EXIT_MOTION_SETTING_ID
  }
])
