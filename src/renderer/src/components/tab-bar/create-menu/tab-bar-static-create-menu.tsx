import React from 'react'
import {
  MENU_ICON_STROKE_WIDTH,
  FilePlus,
  FileText,
  Globe,
  Smartphone,
  SquareTerminal
} from '@/components/icons/motion-line-icons'
import { useTranslate } from '@/i18n/use-translate'
import { MobileEmulatorTabIntroCallout } from '../../emulator-pane/tab-intro/MobileEmulatorTabIntroCallout'
import { NewTabMenuTipSlot } from '../menu-fit/NewTabMenuTipSlot'
import { ShellIcon } from '../../terminal/shells/ShellIcon'
import { useAppStore } from '@/store/index'
import { usePluginNewFiles } from '@/store/plugins/file-creation/plugin-new-files'
import { PluginContributionIcon } from '../../plugins/PluginContributionIcon'
import type { WindowsShellMenuEntry } from './tab-bar-windows-shell-options'
import { isMacOs } from '../model/use-tab-bar-runtime-model'
import type { TabBarCreateMenuController } from './tab-bar-create-menu-contract'
import type { TabBarProps } from '../tab-bar-props'
import { TabBarCreateRow } from './TabBarCreateRow'
import { NEW_TAB_MENU_LAYOUT_SETTING } from '../../../../../shared/new-tab-menu/new-tab-menu-layout'
import {
  CREATE_ROW_MOBILE_EMULATOR_ID,
  CREATE_ROW_TERMINAL_ID,
  type TabBarCreateRowItem
} from './tab-bar-create-row-item'

const ICON_CLASS = 'size-4'

export type TabBarStaticCreateMenuActions = Pick<
  TabBarProps,
  | 'newTabMenuSurface'
  | 'onNewTerminalTab'
  | 'onNewTerminalWithShell'
  | 'onNewBrowserTab'
  | 'onNewSimulatorTab'
  | 'onNewFileTab'
  | 'onOpenFileTab'
>

export function TabBarStaticCreateMenu({
  groupId,
  terminalOnly,
  mobileEmulatorEnabled,
  managedBrowserCreationEnabled,
  mobileEmulatorCreationEnabled,
  workspaceHasSimulatorTab,
  showMobileEmulatorIntroCallout,
  props,
  windowsShellEntries,
  shellLaunchTarget,
  queueNewActiveTerminalFocusAfterNewTabMenuClose
}: {
  props: TabBarStaticCreateMenuActions
  groupId: string
  terminalOnly: boolean
  mobileEmulatorEnabled: boolean
  managedBrowserCreationEnabled: boolean
  mobileEmulatorCreationEnabled: boolean
  workspaceHasSimulatorTab: boolean
  showMobileEmulatorIntroCallout: boolean
  windowsShellEntries: WindowsShellMenuEntry[] | undefined
  shellLaunchTarget: TabBarCreateMenuController['shellLaunchTarget']
  queueNewActiveTerminalFocusAfterNewTabMenuClose: () => void
}): React.ReactNode {
  const t = useTranslate()
  const {
    newTabMenuSurface = 'tab-bar',
    onNewTerminalTab,
    onNewTerminalWithShell,
    onNewBrowserTab,
    onNewSimulatorTab,
    onNewFileTab,
    onOpenFileTab
  } = props
  const pluginNewFiles = usePluginNewFiles()
  // A teammate's emulator streams the host's simulator to their own tab, as a paired desktop's does.
  const emulatorOffered = !terminalOnly && mobileEmulatorCreationEnabled
  const simulatorAvailable = emulatorOffered && mobileEmulatorEnabled

  const terminalItems: TabBarCreateRowItem[] =
    windowsShellEntries && onNewTerminalWithShell
      ? windowsShellEntries.map((entry, index) => ({
          // Why: the first entry is the default shell, which New Terminal's shortcut opens.
          id: index === 0 ? CREATE_ROW_TERMINAL_ID : `${CREATE_ROW_TERMINAL_ID}:${entry.shell}`,
          locked: index === 0,
          label: `${t('tabBar.createMenu.newTerminalWithShell', 'New terminal:')} ${entry.label}`,
          icon: <ShellIcon shell={entry.shell} size={16} />,
          actionId: index === 0 ? 'tab.newTerminal' : undefined,
          run: () => {
            queueNewActiveTerminalFocusAfterNewTabMenuClose()
            onNewTerminalWithShell(shellLaunchTarget(entry.shell))
          }
        }))
      : [
          {
            id: CREATE_ROW_TERMINAL_ID,
            locked: true,
            label: t('tabBar.createMenu.newTerminal', 'New terminal'),
            icon: <SquareTerminal className={ICON_CLASS} strokeWidth={MENU_ICON_STROKE_WIDTH} />,
            actionId: 'tab.newTerminal',
            run: () => {
              queueNewActiveTerminalFocusAfterNewTabMenuClose()
              onNewTerminalTab()
            }
          }
        ]
  const browserItems: TabBarCreateRowItem[] =
    !terminalOnly && managedBrowserCreationEnabled
      ? [
          {
            id: 'browser',
            label: t('tabBar.createMenu.newBrowserTab', 'New browser tab'),
            icon: <Globe className={ICON_CLASS} strokeWidth={MENU_ICON_STROKE_WIDTH} />,
            actionId: 'tab.newBrowser',
            run: onNewBrowserTab
          }
        ]
      : []
  const markdownItems: TabBarCreateRowItem[] =
    !terminalOnly && onNewFileTab
      ? [
          {
            id: 'markdown',
            label: t('tabBar.createMenu.newMarkdown', 'New markdown'),
            icon: <FilePlus className={ICON_CLASS} strokeWidth={MENU_ICON_STROKE_WIDTH} />,
            actionId: 'tab.newMarkdown',
            run: onNewFileTab
          },
          // Plugin file types create files the same way, so they travel with New Markdown.
          ...pluginNewFiles.map((newFile): TabBarCreateRowItem => ({
            id: `plugin-file:${newFile.key}`,
            label: newFile.title,
            detail: newFile.pluginName,
            icon: (
              <PluginContributionIcon
                url={newFile.iconUrl}
                fallback={FilePlus}
                className={ICON_CLASS}
              />
            ),
            run: () => {
              void useAppStore.getState().openNewPluginFileInActiveWorkspace(newFile, groupId)
            }
          }))
        ]
      : []
  const openMarkdownItems: TabBarCreateRowItem[] =
    !terminalOnly && onOpenFileTab
      ? [
          {
            id: 'open-markdown',
            label: t('tabBar.createMenu.openFile', 'Open file…'),
            icon: <FileText className={ICON_CLASS} strokeWidth={MENU_ICON_STROKE_WIDTH} />,
            actionId: 'tab.openMarkdown',
            run: onOpenFileTab
          }
        ]
      : []
  const simulatorItems: TabBarCreateRowItem[] =
    onNewSimulatorTab && simulatorAvailable
      ? [
          {
            id: CREATE_ROW_MOBILE_EMULATOR_ID,
            label: workspaceHasSimulatorTab
              ? t('tabBar.createMenu.goToMobileEmulator', 'Go to mobile emulator')
              : t('tabBar.createMenu.newMobileEmulator', 'New mobile emulator'),
            icon: <Smartphone className={ICON_CLASS} strokeWidth={MENU_ICON_STROKE_WIDTH} />,
            actionId: 'tab.newSimulator',
            run: onNewSimulatorTab
          }
        ]
      : // Only surfaces that can host an emulator offer turning it back on.
        newTabMenuSurface === 'tab-bar' && emulatorOffered && !mobileEmulatorEnabled
        ? [
            {
              // Why: the customizer is where people look for a missing icon, so it can turn the feature back on.
              id: CREATE_ROW_MOBILE_EMULATOR_ID,
              label: t('tabBar.createMenu.newMobileEmulator', 'New mobile emulator'),
              icon: <Smartphone className={ICON_CLASS} strokeWidth={MENU_ICON_STROKE_WIDTH} />,
              actionId: 'tab.newSimulator',
              run: () => {},
              enable: () => useAppStore.getState().updateSettings({ mobileEmulatorEnabled: true })
            }
          ]
        : []
  const items =
    newTabMenuSurface === 'floating-panel'
      ? [
          ...markdownItems,
          ...openMarkdownItems,
          ...terminalItems,
          ...browserItems,
          ...simulatorItems
        ]
      : [
          ...terminalItems,
          ...browserItems,
          ...markdownItems,
          ...openMarkdownItems,
          ...simulatorItems
        ]

  return (
    <TabBarCreateRow
      items={items}
      customizable={!terminalOnly}
      layoutSetting={NEW_TAB_MENU_LAYOUT_SETTING[newTabMenuSurface]}
      renderBelow={(shownIds, anchor) => (
        <NewTabMenuTipSlot
          eligible={
            showMobileEmulatorIntroCallout && isMacOs && shownIds.has(CREATE_ROW_MOBILE_EMULATOR_ID)
          }
        >
          <MobileEmulatorTabIntroCallout anchor={anchor} />
        </NewTabMenuTipSlot>
      )}
    />
  )
}
