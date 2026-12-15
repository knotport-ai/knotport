import { createLocalizedCatalog } from '@/i18n/localized-catalog'
import { translate } from '@/i18n/i18n'
import {
  NETWORK_SKILL_SHARING_SETTINGS_TARGET_ID,
  NETWORK_SHOW_SKILLS_BUTTON_SETTINGS_TARGET_ID
} from '../navigation/settings-navigation-types'
import { translateSearchKeyword } from '../search/settings-search-keywords'
import type { SettingsSearchEntry } from '../search/settings-search'

function buildArtifactsSettingsSearchEntries(includeDesktopOnly: boolean): SettingsSearchEntry[] {
  return [
    {
      title: translate(
        'auto.components.settings.artifacts.allowPublishing',
        'Allow publishing public artifact links'
      ),
      description: translate(
        'auto.components.settings.artifacts.allowPublishingSearchDescription',
        'Allow Knotport to publish HTML and Markdown files as public links.'
      ),
      keywords: [
        ...translateSearchKeyword('auto.components.settings.artifacts.keywordNetwork', 'network'),
        ...translateSearchKeyword(
          'auto.components.settings.artifacts.keywordArtifacts',
          'artifacts'
        ),
        ...translateSearchKeyword('auto.components.settings.artifacts.keywordShare', 'share'),
        ...translateSearchKeyword('auto.components.settings.artifacts.keywordPublish', 'publish'),
        ...translateSearchKeyword('auto.components.settings.artifacts.keywordPublic', 'public'),
        ...translateSearchKeyword(
          'auto.components.settings.artifacts.keywordPermission',
          'permission'
        )
      ]
    },
    {
      title: translate('auto.components.settings.artifacts.09f41ce46c', 'Show Network button'),
      description: translate(
        'auto.components.settings.artifacts.showButtonDescription',
        'Show the Network shortcut in the sidebar.'
      ),
      keywords: [
        ...translateSearchKeyword('auto.components.settings.artifacts.keywordNetwork', 'network'),
        ...translateSearchKeyword(
          'auto.components.settings.artifacts.keywordArtifacts',
          'artifacts'
        ),
        ...translateSearchKeyword('auto.components.settings.artifacts.keywordShare', 'share'),
        ...translateSearchKeyword('auto.components.settings.artifacts.keywordHtml', 'HTML'),
        ...translateSearchKeyword('auto.components.settings.artifacts.keywordMarkdown', 'Markdown'),
        ...translateSearchKeyword('auto.components.settings.artifacts.keywordUpload', 'upload')
      ]
    },
    {
      title: translate('auto.components.settings.artifacts.7b2b114099', 'Open Network'),
      description: translate(
        'auto.components.settings.artifacts.openArtifactsDescriptionV2',
        'Preview, copy, and manage links shared through your account.'
      ),
      keywords: [
        ...translateSearchKeyword('settings.sharedLinks.title', 'Shared links'),
        ...translateSearchKeyword('settings.sharedLinks.keywordBots', 'bots'),
        ...translateSearchKeyword('settings.sharedLinks.keywordSkills', 'skills'),
        ...translateSearchKeyword('settings.sharedLinks.keywordShare', 'share'),
        ...translateSearchKeyword('auto.components.settings.artifacts.keywordNetwork', 'network'),
        ...translateSearchKeyword('settings.search.keywordSharedLink', 'shared link'),
        ...translateSearchKeyword('settings.search.keywordPublishedLinks', 'published links')
      ]
    },
    ...(includeDesktopOnly
      ? [
          {
            title: translate('auto.components.skills.SkillsPage.f43ad6edf3', 'Skills'),
            targetSectionId: NETWORK_SKILL_SHARING_SETTINGS_TARGET_ID,
            keywords: translateSearchKeyword(
              'auto.components.settings.shareSkills.keywordSkills',
              'skills',
              { aliases: ['Share Skills'] }
            )
          },
          {
            title: translate(
              'auto.components.settings.shareSkills.showButton',
              'Show Skills button'
            ),
            description: translate(
              'auto.components.settings.shareSkills.showButtonDescription',
              'Show the Skills shortcut in the sidebar.'
            ),
            targetSectionId: NETWORK_SHOW_SKILLS_BUTTON_SETTINGS_TARGET_ID,
            keywords: [
              ...translateSearchKeyword(
                'auto.components.settings.shareSkills.keywordSkills',
                'skills'
              ),
              ...translateSearchKeyword(
                'auto.components.settings.shareSkills.keywordShare',
                'share'
              ),
              ...translateSearchKeyword(
                'auto.components.settings.artifacts.keywordNetwork',
                'network'
              ),
              ...translateSearchKeyword('settings.search.keywordSidebar', 'sidebar'),
              ...translateSearchKeyword('settings.search.keywordButton', 'button'),
              ...translateSearchKeyword('settings.search.keywordShortcut', 'shortcut')
            ]
          }
        ]
      : [])
  ]
}

const getArtifactsSettingsSearchEntriesWithDesktop = createLocalizedCatalog(() =>
  buildArtifactsSettingsSearchEntries(true)
)
const getArtifactsSettingsSearchEntriesWithoutDesktop = createLocalizedCatalog(() =>
  buildArtifactsSettingsSearchEntries(false)
)

export function getArtifactsSettingsSearchEntries(options?: {
  includeDesktopOnly?: boolean
}): SettingsSearchEntry[] {
  return options?.includeDesktopOnly === false
    ? getArtifactsSettingsSearchEntriesWithoutDesktop()
    : getArtifactsSettingsSearchEntriesWithDesktop()
}
