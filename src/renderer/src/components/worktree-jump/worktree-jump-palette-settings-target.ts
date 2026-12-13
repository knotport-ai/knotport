import {
  NETWORK_SKILL_SHARING_SETTINGS_TARGET_ID,
  type SettingsNavTarget
} from '@/components/settings/navigation/settings-navigation-types'
import { botSettingsTargetFromSectionId } from '@/components/settings/bots/bot-settings-section-ids'

/** The Settings pane (and repo or bot section) a palette settings result opens. */
export function getSettingsTargetFromSectionId(sectionId: string): {
  pane: SettingsNavTarget
  repoId: string | null
  sectionId?: string
} {
  if (sectionId === 'privacy' || sectionId.startsWith('repo-') || sectionId.startsWith('group-')) {
    return { pane: 'general', repoId: null }
  }
  if (sectionId === 'share-skills') {
    return {
      pane: 'artifacts',
      repoId: null,
      sectionId: NETWORK_SKILL_SHARING_SETTINGS_TARGET_ID
    }
  }
  if (sectionId === 'shared-links') {
    return {
      pane: 'artifacts',
      repoId: null
    }
  }
  const pane = sectionId as SettingsNavTarget
  return botSettingsTargetFromSectionId(sectionId) ?? { pane, repoId: null }
}
