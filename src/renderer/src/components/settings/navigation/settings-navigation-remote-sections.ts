import { translateSearchKeyword } from '../search/settings-search-keywords'
import { projectGroupHookOwner } from '../../../../../shared/workspace-setup/hooks/workspace-hook-owner'
import { getRepositoryGitHooksSearchEntries } from '@/components/settings/repository/hooks/repository-git-hooks-search-entries'
import { getAdvancedPaneSearchEntries } from '@/components/settings/advanced/advanced-search'
import { getDeveloperPermissionsPaneSearchEntries } from '@/components/settings/developer-permissions/developer-permissions-search'
import { getExperimentalPaneSearchEntries } from '@/components/settings/advanced/experimental-search'
import { getWslHostsSearchEntries } from '@/components/settings/wsl/hosts/wsl-hosts-search'
import { getRepositoryPaneSearchEntries } from '@/components/settings/repository/repository-search'
import { buildSettingsProjectList } from '@/components/settings/navigation/settings-project-list'
import { getSettingsGroupSectionId } from '@/components/settings/navigation/settings-project-tree'
import {
  getSettingsCheckoutsSearchEntry,
  groupSettingsCheckoutsByHost
} from './settings-checkout-list'
import { getMobileSettingsPaneSearchEntries } from '@/components/settings/mobile/mobile-settings-search'
import { getSshPaneSearchEntries } from '@/components/settings/ssh/ssh-search'
import { translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'
import type { SettingsNavSection } from '@/components/settings/navigation/settings-navigation-types'
import { getRepoKindLabel, isFolderRepo } from '../../../../../shared/repository/repo-kind'
import type { Repo } from '../../../../../shared/repository/repo-types'
import {
  Bug,
  Cable,
  FlaskConical,
  Lock,
  Server,
  ShieldCheck,
  SlidersHorizontal,
  Smartphone,
  Wrench
} from 'lucide-react'
import {
  showsDesktopOnlySettings,
  type SettingsNavigationBuildOptions
} from './settings-navigation-build-options'

export function buildRemoteSettingsSections(
  options: SettingsNavigationBuildOptions,
  runtimeEnvironmentsSearchEntry: SettingsNavSection['searchEntries'][number],
  t: Translate = translate
): SettingsNavSection[] {
  const {
    isMac,
    isWebClient,
    isDev,
    optInOnlyExperiments,
    accountSelfDeleteAvailable = false
  } = options
  const showDesktopOnlySettings = showsDesktopOnlySettings(options)
  return [
    ...(showDesktopOnlySettings
      ? [
          {
            id: 'mobile',
            title: t('settings.phoneAndGateways.title', 'Phone & Gateways'),
            description: t(
              'settings.phoneAndGateways.description',
              'Pair your phone, and choose how it reaches this computer and your cloud gateway.'
            ),
            icon: Smartphone,
            searchEntries: getMobileSettingsPaneSearchEntries(),
            group: 'remote'
          },
          {
            id: 'ssh',
            title: t('auto.hooks.useSettingsNavigationMetadata.94a5afe910', 'SSH Hosts'),
            description: t(
              'auto.hooks.useSettingsNavigationMetadata.31e57d1c70',
              'Use existing machines over SSH for files, terminals, Git, and workspaces.'
            ),
            icon: Cable,
            searchEntries: getSshPaneSearchEntries(),
            group: 'remote'
          }
        ]
      : []),
    {
      id: 'servers',
      title: t('auto.hooks.useSettingsNavigationMetadata.de0c2907a1', 'Remote Knotport Servers'),
      description: isWebClient
        ? t('auto.components.settings.Settings.7686cb5c36', 'Connect to a saved Knotport server.')
        : t(
            'auto.components.settings.Settings.remoteServersDescription',
            'Connect to Knotport on another computer.'
          ),
      icon: Server,
      searchEntries: [runtimeEnvironmentsSearchEntry, ...getWslHostsSearchEntries()],
      group: 'remote'
    },
    ...(showDesktopOnlySettings && isMac
      ? [
          {
            id: 'developer-permissions',
            title: t('auto.hooks.useSettingsNavigationMetadata.d91ae31fbd', 'macOS Permissions'),
            description: t(
              'auto.hooks.useSettingsNavigationMetadata.65ec7d1968',
              'macOS privacy access for terminal-launched developer tools.'
            ),
            icon: ShieldCheck,
            searchEntries: getDeveloperPermissionsPaneSearchEntries(),
            group: 'security'
          }
        ]
      : []),
    {
      id: 'privacy',
      title: t('auto.components.settings.Settings.privacyTitle', 'Privacy and security'),
      description: t(
        'auto.components.settings.Settings.privacyDescription',
        'Review sandboxing, remote commands, encryption and connector activity.'
      ),
      icon: Lock,
      searchEntries: [
        {
          title: t('settings.privacy.trustControls.title', 'Trust and isolation'),
          description: t(
            'settings.privacy.trustControls.description',
            'Review sandboxing, signature checks and tool schema integrity.'
          ),
          keywords: [
            ...translateSearchKeyword('settings.search.keywordPrivacy', 'privacy'),
            ...translateSearchKeyword('settings.search.keywordSecurity', 'security'),
            ...translateSearchKeyword('settings.search.keywordSandbox', 'sandbox'),
            ...translateSearchKeyword('settings.search.keywordTailnet-lock', 'tailnet-lock'),
            ...translateSearchKeyword('settings.search.keywordMcp', 'mcp'),
            ...translateSearchKeyword('settings.search.keywordAudit', 'audit'),
            ...translateSearchKeyword('settings.search.keywordEncryption', 'encryption')
          ]
        },
        {
          title: t('settings.privacy.auditLog.title', 'Security audit log'),
          description: t(
            'settings.privacy.auditLog.searchDescription',
            'Hash-chained record of security policy, egress, and connector approvals.'
          ),
          keywords: [
            ...translateSearchKeyword('settings.search.keywordAudit', 'audit'),
            ...translateSearchKeyword('settings.search.keywordLog', 'log'),
            ...translateSearchKeyword('settings.search.keywordHash', 'hash'),
            ...translateSearchKeyword('settings.search.keywordEgress', 'egress'),
            ...translateSearchKeyword('settings.search.keywordConnector', 'connector'),
            ...translateSearchKeyword('settings.search.keywordSecurity', 'security')
          ]
        }
      ],
      group: 'security'
    },
    ...(showDesktopOnlySettings
      ? [
          {
            id: 'advanced',
            title: t('auto.hooks.useSettingsNavigationMetadata.580a04cd81', 'Advanced'),
            description: t(
              'auto.hooks.useSettingsNavigationMetadata.e338c507c1',
              'Low-level compatibility settings for troubleshooting.'
            ),
            icon: Wrench,
            searchEntries: getAdvancedPaneSearchEntries({
              includeDeleteAccount: accountSelfDeleteAvailable
            }),
            group: 'advanced'
          }
        ]
      : []),
    // Packaged/web builds must reject dev navigation even when callers pass isDev=true.
    ...(showDesktopOnlySettings && import.meta.env.DEV && isDev
      ? [
          {
            id: 'dev',
            title: t('auto.hooks.useSettingsNavigationMetadata.dev', 'Dev Tools'),
            description: t(
              'auto.hooks.useSettingsNavigationMetadata.devDescription',
              'Dev-only tools for exercising UI states.'
            ),
            // Use a distinct icon from sibling Advanced settings so adjacent rows remain distinguishable.
            icon: Bug,
            searchEntries: getDevToolsPaneSearchEntries(t),
            group: 'advanced',
            badge: t('auto.hooks.useSettingsNavigationMetadata.devBadge', 'Dev')
          }
        ]
      : []),
    {
      id: 'experimental',
      title: t('auto.hooks.useSettingsNavigationMetadata.225071c560', 'Experimental'),
      description: t(
        'auto.hooks.useSettingsNavigationMetadata.4a728cd56b',
        'New features that are still taking shape. Give them a try.'
      ),
      icon: FlaskConical,
      searchEntries: getExperimentalPaneSearchEntries(optInOnlyExperiments),
      group: 'experimental'
    }
  ]
}

/** One page per project, last in Settings as projects are last in the sidebar. */
export function buildProjectSettingsSections(
  {
    isWindowsTerminalHost,
    repos,
    projectGroups = [],
    projectGrouping
  }: SettingsNavigationBuildOptions,
  reposById: ReadonlyMap<string, Repo>,
  t: Translate = translate
): SettingsNavSection[] {
  // Collapse host-specific repo rows to one project entry using the same inputs as settings panes.
  return [
    ...projectGroups.flatMap((group) => {
      const owner = projectGroupHookOwner(group)
      return owner
        ? [
            {
              id: getSettingsGroupSectionId(owner.id),
              title: group.settingsLabel ?? group.name,
              description: owner.path,
              icon: SlidersHorizontal,
              searchEntries: getRepositoryGitHooksSearchEntries(owner, t, {
                showArchive: group.supportsArchiveHooks === true
              }),
              group: 'repositories'
            }
          ]
        : []
    }),
    ...buildSettingsProjectList(repos, projectGrouping).map((settingsProject) => {
      const { project, representativeRepoId, setups } = settingsProject
      const representativeRepo = reposById.get(representativeRepoId) ?? repos[0]
      const hostCount = groupSettingsCheckoutsByHost(setups).length
      const hostSummary =
        hostCount > 1
          ? t('auto.hooks.useSettingsNavigationMetadata.projectHostsSummary', '{{value0}} hosts', {
              value0: hostCount
            })
          : (setups[0]?.path ?? representativeRepo.path)
      const searchEntries = getRepositoryPaneSearchEntries(
        representativeRepo,
        { windowsRuntimeSupported: isWindowsTerminalHost },
        t
      )
      if (!isFolderRepo(representativeRepo)) {
        searchEntries.push(getSettingsCheckoutsSearchEntry(setups, t))
      }
      return {
        id: `repo-${representativeRepoId}`,
        title: project.displayName,
        description: `${getRepoKindLabel(project)} • ${hostSummary}`,
        icon: SlidersHorizontal,
        searchEntries,
        group: 'repositories'
      }
    })
  ]
}

function getDevToolsPaneSearchEntries(
  t: Translate = translate
): SettingsNavSection['searchEntries'] {
  return [
    {
      title: t(
        'auto.hooks.useSettingsNavigationMetadata.devSearchNotificationPlayground',
        'Notification playground'
      ),
      description: t(
        'auto.hooks.useSettingsNavigationMetadata.devSearchNotificationPlaygroundDescription',
        'Trigger representative toast and notification UI states.'
      ),
      keywords: [
        t('auto.hooks.useSettingsNavigationMetadata.devSearchKeywordDev', 'dev'),
        t('auto.hooks.useSettingsNavigationMetadata.devSearchKeywordToast', 'toast'),
        t('auto.hooks.useSettingsNavigationMetadata.devSearchKeywordSonner', 'sonner'),
        t('auto.hooks.useSettingsNavigationMetadata.devSearchKeywordError', 'error'),
        t('auto.hooks.useSettingsNavigationMetadata.devSearchKeywordNotification', 'notification')
      ]
    }
  ]
}
