import { describe, expect, it } from 'vitest'
import { KnotportNetworkIcon } from '@/components/icons/KnotportNetworkIcon'
import { KnotportTasksIcon } from '@/components/icons/KnotportTasksIcon'
import {
  NETWORK_SHOW_SKILLS_BUTTON_SETTINGS_TARGET_ID,
  NETWORK_SKILL_SHARING_SETTINGS_TARGET_ID
} from '@/components/settings/navigation/settings-navigation-types'
import { buildSettingsNavigationMetadata } from '@/components/settings/navigation/useSettingsNavigationMetadata'
import { getSettingsTargetFromSectionId } from '@/components/worktree-jump/worktree-jump-palette-settings-target'
import { buildCmdJSettingsResults, rankCmdJMiddleResults } from './palette-results'

describe('Cmd+J settings results', () => {
  it('opens the single DeepSeek provider result for its balance row wording', () => {
    const sections = buildSettingsNavigationMetadata({
      isMac: true,
      isWindows: false,
      isWebClient: false,
      repos: []
    })
    const settingsResults = buildCmdJSettingsResults(sections)
    const deepSeekId = 'settings:accounts:accounts-deepseek'

    expect(settingsResults.filter((result) => result.id === deepSeekId)).toHaveLength(1)
    const [top] = rankCmdJMiddleResults({
      query: 'account balance',
      settingsResults,
      actionResults: []
    })
    expect(top).toMatchObject({ id: deepSeekId, qualityClass: 'exact-intent' })
  })

  it('omits the removed legacy Plugins, Projects, and Privacy settings sections', () => {
    const sections = buildSettingsNavigationMetadata({
      isMac: true,
      isWindows: false,
      isWebClient: false,
      repos: [
        {
          id: 'knotport',
          path: '/code/knotport',
          displayName: 'knotport',
          badgeColor: '',
          addedAt: 0
        }
      ]
    })
    const settingsResults = buildCmdJSettingsResults(sections)

    expect(settingsResults.some((result) => result.sectionId === 'plugins')).toBe(false)
    expect(settingsResults.some((result) => result.sectionId === 'privacy')).toBe(false)
    expect(settingsResults.some((result) => result.sectionId.startsWith('repo-'))).toBe(false)
    expect(
      rankCmdJMiddleResults({
        query: 'No telemetry',
        settingsResults,
        actionResults: []
      })
    ).toEqual([])
    expect(
      rankCmdJMiddleResults({
        query: 'Send app diagnostics to support',
        settingsResults,
        actionResults: []
      })
    ).toEqual([])
    expect(getSettingsTargetFromSectionId('privacy')).toEqual({
      pane: 'general',
      repoId: null
    })
    expect(getSettingsTargetFromSectionId('repo-knotport')).toEqual({
      pane: 'general',
      repoId: null
    })
    expect(getSettingsTargetFromSectionId('group-acme')).toEqual({
      pane: 'general',
      repoId: null
    })
  })

  it('labels the artifacts settings section as Network with KnotportNetworkIcon', () => {
    const sections = buildSettingsNavigationMetadata({
      isMac: true,
      isWindows: false,
      isWebClient: false,
      repos: []
    })
    const networkSection = sections.find((section) => section.id === 'artifacts')
    expect(networkSection?.title).toBe('Network')
    expect(networkSection?.icon).toBe(KnotportNetworkIcon)
  })

  it('uses KnotportTasksIcon for Task Sources and routes Share Skills search under Network', () => {
    const sections = buildSettingsNavigationMetadata({
      isMac: true,
      isWindows: false,
      isWebClient: false,
      repos: []
    })
    expect(sections.find((section) => section.id === 'tasks')?.icon).toBe(KnotportTasksIcon)
    expect(sections.find((section) => section.id === 'share-skills')).toBeUndefined()

    const settingsResults = buildCmdJSettingsResults(sections)
    const [shareSkillsTop] = rankCmdJMiddleResults({
      query: 'Share Skills',
      settingsResults,
      actionResults: []
    })
    expect(shareSkillsTop).toMatchObject({
      sectionId: 'artifacts',
      targetSectionId: NETWORK_SKILL_SHARING_SETTINGS_TARGET_ID
    })

    const [showSkillsTop] = rankCmdJMiddleResults({
      query: 'Show Skills button',
      settingsResults,
      actionResults: []
    })
    expect(showSkillsTop).toMatchObject({
      sectionId: 'artifacts',
      targetSectionId: NETWORK_SHOW_SKILLS_BUTTON_SETTINGS_TARGET_ID
    })

    expect(getSettingsTargetFromSectionId('share-skills')).toEqual({
      pane: 'artifacts',
      repoId: null,
      sectionId: NETWORK_SKILL_SHARING_SETTINGS_TARGET_ID
    })
  })

  it('omits standalone shared-links and routes shared links queries to Network', () => {
    const sections = buildSettingsNavigationMetadata({
      isMac: true,
      isWindows: false,
      isWebClient: false,
      botsEnabled: true,
      repos: []
    })
    expect(sections.find((section) => section.id === 'shared-links')).toBeUndefined()

    const settingsResults = buildCmdJSettingsResults(sections)
    expect(settingsResults.some((result) => result.sectionId === 'shared-links')).toBe(false)

    const [sharedLinksTop] = rankCmdJMiddleResults({
      query: 'shared links',
      settingsResults,
      actionResults: []
    })
    expect(sharedLinksTop).toMatchObject({
      id: 'settings:artifacts',
      sectionId: 'artifacts',
      title: 'Network'
    })

    expect(getSettingsTargetFromSectionId('shared-links')).toEqual({
      pane: 'artifacts',
      repoId: null
    })
  })
})
