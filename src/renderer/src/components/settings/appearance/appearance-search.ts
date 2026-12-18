import uiLanguageLabels from '../../../../../shared/i18n/locales/ui-language-labels.json'
import type { SettingsSearchEntry } from '../search/settings-search'
import { getTerminalAppearanceSearchEntries } from '../terminal/terminal-search'
import { getSidebarEntries, getWorkspaceCardLayoutEntry } from './appearance-sidebar-search'
import { createLocalizedCatalog } from '@/i18n/localized-catalog'
import { isLocalDesktopHost } from '@/app-shell/platform/web-client-location'
import { translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'
import { translateSearchKeyword } from '../search/settings-search-keywords'
import { SHOW_UI_LANGUAGE_SETTING } from '@/i18n/supported-languages'
import { getStatusBarToggles } from './appearance-status-bar-search'
import { getUsagePercentageDisplayEntry } from './appearance-usage-percentage-search'
import { getStatusBarUsageFormatEntry } from './appearance-status-bar-usage-format-search'
import { getMenuBarIconEntries, getSystemTrayEntries } from './appearance-system-presence-search'
import { getReduceVisualEffectsEntries } from './appearance-reduce-visual-effects-search'
import { getAppIconEntries } from './appearance-app-icon-search'
import { getFollowSymlinkedDirectoriesEntry } from './appearance-symlink-search'
export * from './appearance-symlink-search'

export const getHolidayEntry = createLocalizedCatalog((): SettingsSearchEntry => ({
  title: translate('holiday.title', 'Holiday decorations'),
  description: translate(
    'holiday.description',
    'Auto shows snow and ornaments above the message box from December 15 to January 5.'
  ),
  targetSectionId: 'holiday-decorations'
}))

export const getThemeEntries = createLocalizedCatalog((): SettingsSearchEntry[] => [
  {
    title: translate('auto.components.settings.appearance.search.71e06350b4', 'Theme'),
    description: translate(
      'auto.components.settings.appearance.search.0709c794f7',
      'Choose how Knotport looks in the app window.'
    ),
    keywords: [
      ...translateSearchKeyword('auto.components.settings.appearance.search.262fe1d24f', 'dark'),
      ...translateSearchKeyword('auto.components.settings.appearance.search.44d873fd18', 'light'),
      ...translateSearchKeyword('auto.components.settings.appearance.search.3a9b69d734', 'system')
    ]
  }
])

export const getLanguageEntries = createLocalizedCatalog((): SettingsSearchEntry[] => [
  {
    title: translate('settings.appearance.language.title', 'Language'),
    description: translate(
      'settings.appearance.language.description',
      'Choose the language used by the Knotport interface.'
    ),
    keywords: [
      ...translateSearchKeyword('settings.appearance.language.title', 'Language'),
      ...translateSearchKeyword(
        'settings.appearance.language.description',
        'Choose the language used by the Knotport interface.'
      ),
      ...translateSearchKeyword('settings.appearance.language.system', 'System'),
      ...translateSearchKeyword('settings.appearance.language.english', 'English'),
      ...translateSearchKeyword(
        'settings.appearance.language.chinese',
        uiLanguageLabels.nativeNames.zh
      ),
      ...translateSearchKeyword(
        'settings.appearance.language.chineseTraditional',
        uiLanguageLabels.nativeNames['zh-Hant']
      ),
      ...translateSearchKeyword(
        'settings.appearance.language.korean',
        uiLanguageLabels.nativeNames.ko
      ),
      ...translateSearchKeyword(
        'settings.appearance.language.japanese',
        uiLanguageLabels.nativeNames.ja
      ),
      ...translateSearchKeyword('settings.appearance.language.spanish', 'Español'),
      ...translateSearchKeyword('settings.appearance.language.french', 'Français'),
      ...translateSearchKeyword('settings.appearance.language.portuguese', 'Português (Brasil)'),
      ...translateSearchKeyword('settings.appearance.language.russian', 'Русский'),
      ...translateSearchKeyword('settings.appearance.language.turkish', 'Türkçe'),
      ...translateSearchKeyword('settings.appearance.language.german', 'Deutsch'),
      // Index native language words in every locale so users can find their language from an unfamiliar UI.
      ...uiLanguageLabels.searchTerms,
      ...translateSearchKeyword(
        'auto.components.settings.appearance.search.language.locale',
        'locale'
      ),
      ...translateSearchKeyword('auto.components.settings.appearance.search.language.i18n', 'i18n'),
      ...translateSearchKeyword(
        'auto.components.settings.appearance.search.language.translation',
        'translation'
      )
    ]
  }
])

const getZoomEntryCatalog = createLocalizedCatalog((): SettingsSearchEntry[] => [
  {
    title: translate('auto.components.settings.AppearancePane.173edfb768', 'App size'),
    description: translate(
      'auto.components.settings.appearance.search.adddb91a3d',
      'Scale the entire application interface.'
    ),
    keywords: [
      ...translateSearchKeyword('auto.components.settings.appearance.search.37e6b58b0e', 'UI zoom'),
      ...translateSearchKeyword('auto.components.settings.appearance.search.3ae5de6101', 'zoom'),
      ...translateSearchKeyword('auto.components.settings.appearance.search.0952091186', 'scale'),
      ...translateSearchKeyword('auto.components.settings.appearance.search.0c83659f48', 'shortcut')
    ]
  }
])

export const getZoomEntries = () => (isLocalDesktopHost() ? getZoomEntryCatalog() : [])

export const getTypographyEntries = createLocalizedCatalog((): SettingsSearchEntry[] => [
  {
    title: translate('auto.components.settings.appearance.search.aff6e6afdf', 'IDE font'),
    description: translate(
      'auto.components.settings.appearance.search.07c7c38fac',
      'Choose the font used by the Knotport interface.'
    ),
    keywords: [
      ...translateSearchKeyword('auto.components.settings.appearance.search.24094af355', 'font'),
      ...translateSearchKeyword(
        'auto.components.settings.appearance.search.a0e09aed9c',
        'typeface'
      ),
      ...translateSearchKeyword(
        'auto.components.settings.appearance.search.8b36fb3f64',
        'typography'
      ),
      ...translateSearchKeyword('auto.components.settings.appearance.search.fab91464dd', 'ide'),
      ...translateSearchKeyword(
        'auto.components.settings.appearance.search.1f2880a9d5',
        'knotport'
      ),
      ...translateSearchKeyword(
        'auto.components.settings.appearance.search.5095258df2',
        'interface'
      ),
      ...translateSearchKeyword('auto.components.settings.appearance.search.36e006efc1', 'app'),
      ...translateSearchKeyword('auto.components.settings.appearance.search.2f12e1aa3a', 'ui')
    ]
  }
])

export const getLayoutEntries = createLocalizedCatalog((): SettingsSearchEntry[] => [
  {
    title: translate(
      'auto.components.settings.appearance.search.4af9002a0c',
      'Show Git-ignored files'
    ),
    description: translate(
      'auto.components.settings.appearance.search.7164edf71a',
      'Dim files matched by .gitignore in the file explorer.'
    ),
    keywords: [
      ...translateSearchKeyword('auto.components.settings.appearance.search.bce3ac317a', 'git'),
      ...translateSearchKeyword(
        'auto.components.settings.appearance.search.08c86bf58e',
        'gitignore'
      ),
      ...translateSearchKeyword('auto.components.settings.appearance.search.9f2df826ac', 'ignored'),
      ...translateSearchKeyword(
        'auto.components.settings.appearance.search.c1bca1885a',
        'file explorer'
      ),
      ...translateSearchKeyword('auto.components.settings.appearance.search.5bff6a2ef0', 'sidebar'),
      ...translateSearchKeyword('auto.components.settings.appearance.search.648eeada79', 'hide')
    ]
  },
  getFollowSymlinkedDirectoriesEntry()
])

export const getTitlebarEntries = createLocalizedCatalog((): SettingsSearchEntry[] => [
  {
    title: translate('auto.components.settings.appearance.search.fb2353b8dd', 'Titlebar app name'),
    description: translate(
      'auto.components.settings.appearance.search.18b4c4c30b',
      'Show Knotport in the titlebar.'
    ),
    keywords: [
      ...translateSearchKeyword(
        'auto.components.settings.appearance.search.bed343b03e',
        'titlebar'
      ),
      ...translateSearchKeyword(
        'auto.components.settings.appearance.search.1f2880a9d5',
        'knotport'
      ),
      ...translateSearchKeyword('auto.components.settings.appearance.search.36e006efc1', 'app'),
      ...translateSearchKeyword('auto.components.settings.appearance.search.51f957ce39', 'name'),
      ...translateSearchKeyword('auto.components.settings.appearance.search.a895d0f938', 'brand')
    ]
  }
])

export function getTilingWindowModeEntry(t: Translate = translate): SettingsSearchEntry {
  return {
    title: t('settings.appearance.tilingWindowMode.title', 'Tiling window manager mode'),
    description: t(
      'settings.appearance.tilingWindowMode.description',
      'Hide the minimize and maximize buttons and bring workspace tabs to the top edge. Move and resize the window with your window manager.'
    ),
    keywords: [
      ...translateSearchKeyword(
        'auto.components.settings.appearance.search.bed343b03e',
        'titlebar',
        { aliases: ['Linux', 'Hyprland', 'Sway', 'i3'] },
        t
      )
    ]
  }
}

/** Search entries for every Status Bar control, including the per-provider toggles. */
export const getStatusBarEntries = createLocalizedCatalog((): SettingsSearchEntry[] => [
  getUsagePercentageDisplayEntry(),
  getStatusBarUsageFormatEntry(),
  ...getStatusBarToggles().map(({ title, description, keywords }) => ({
    title,
    description,
    keywords
  }))
])

const getAppearanceSectionEntries = createLocalizedCatalog((): SettingsSearchEntry[] => [
  {
    title: translate('auto.components.settings.AppearancePane.interfaceTitle', 'Interface')
  },
  {
    title: translate('auto.components.settings.AppearancePane.terminalTitle', 'Terminal')
  },
  {
    title: translate('auto.components.settings.AppearancePane.e90c5d745a', 'Window & sidebar'),
    description: translate(
      'auto.components.settings.AppearancePane.windowSidebarSummary',
      'Sidebar, status bar, and file explorer'
    )
  }
])

type AppearancePaneSearchOptions = {
  showDesktopThemeImports?: boolean
  showSystemTray?: boolean
  showMenuBarIcon?: boolean
  showTilingWindowMode?: boolean
  showWorkspaceCardLayout?: boolean
}

export function getAppearancePaneSearchEntries(
  options: AppearancePaneSearchOptions = {}
): SettingsSearchEntry[] {
  return [
    ...getAppearanceSectionEntries(),
    ...getThemeEntries(),
    getHolidayEntry(),
    ...(SHOW_UI_LANGUAGE_SETTING ? getLanguageEntries() : []),
    ...getTypographyEntries(),
    ...getZoomEntries(),
    ...getTerminalAppearanceSearchEntries(options),
    ...getLayoutEntries(),
    ...getTitlebarEntries(),
    ...(options.showTilingWindowMode ? [getTilingWindowModeEntry()] : []),
    ...getReduceVisualEffectsEntries(),
    ...getStatusBarEntries(),
    ...getSidebarEntries(),
    ...(options.showWorkspaceCardLayout ? [getWorkspaceCardLayoutEntry()] : []),
    ...getAppIconEntries(),
    ...getSystemTrayEntries(options),
    ...getMenuBarIconEntries(options)
  ]
}
