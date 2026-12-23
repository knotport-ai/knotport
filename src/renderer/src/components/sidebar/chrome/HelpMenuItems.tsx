import React from 'react'
import { ExternalLink, Keyboard, Loader2, RefreshCw, RotateCw } from 'lucide-react'
import logo from '../../../../../../resources/logo.svg'
import { useAppStore } from '@/store/index'
import { DropdownMenuItem, DropdownMenuSeparator } from '@/components/ui/dropdown-menu'
import { SetupGuideProgressRing } from '../../setup-guide/SetupGuideProgressRing'
import { useTranslate } from '@/i18n/use-translate'
import {
  getUpdateCheckClickOptions,
  getUpdateCheckHint
} from '@/app-shell/updates/update-check-click-options'
import { isRemoteWebClientLocation } from '@/app-shell/platform/web-client-location'
import {
  KNOTPORT_DOWNLOADS_URL,
  updatesManuallyOnLinux
} from '../../../../../shared/updater/manual-linux-updates'
import type { HelpMenuDividers, SetupMilestones } from './help-menu-controller'

const NO_UPDATE_CHECK_MODIFIERS = {
  altKey: false,
  ctrlKey: false,
  metaKey: false,
  shiftKey: false
}

/** Quick tips menu row (opens the unified Quick tips modal). `badge` shows done/total when incomplete. */
export function QuickTipsMenuItemContent({
  milestones,
  progress = 'ring'
}: {
  milestones: SetupMilestones | null
  progress?: 'ring' | 'badge'
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <DropdownMenuItem
      onSelect={() =>
        useAppStore
          .getState()
          .openModal('setup-guide', { telemetrySource: 'help_menu', guide: 'chat' })
      }
    >
      <img
        src={logo}
        alt=""
        aria-hidden="true"
        className="size-3.5 object-contain invert opacity-55 dark:invert-0"
      />
      {t('quickTips.menu.label', 'Quick tips')}
      {milestones ? (
        progress === 'badge' ? (
          <span className="ml-auto rounded-full bg-muted px-1.5 text-[10px] leading-4 text-muted-foreground tabular-nums">
            {milestones.done}/{milestones.total}
          </span>
        ) : (
          <SetupGuideProgressRing
            done={milestones.done}
            total={milestones.total}
            sizeClassName="size-4"
            className="ml-auto"
          />
        )
      ) : null}
    </DropdownMenuItem>
  )
}

export function HelpMenuItems({
  milestones,
  dividers,
  isRestartingKnotport,
  onRestartKnotport
}: {
  milestones: SetupMilestones | null
  dividers: HelpMenuDividers
  isRestartingKnotport: boolean
  onRestartKnotport: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const openSettingsPage = useAppStore((s) => s.openSettingsPage)
  const openSettingsTarget = useAppStore((s) => s.openSettingsTarget)
  const updateStatus = useAppStore((s) => s.updateStatus)
  const updateCheckModifiersRef = React.useRef(NO_UPDATE_CHECK_MODIFIERS)
  const updateCheckHint = getUpdateCheckHint()

  const openShortcutsSettings = (): void => {
    openSettingsTarget({ pane: 'shortcuts', repoId: null })
    openSettingsPage()
  }

  const handleCheckForUpdatesPointerDown = (event: React.PointerEvent): void => {
    updateCheckModifiersRef.current = {
      altKey: event.altKey,
      ctrlKey: event.ctrlKey,
      metaKey: event.metaKey,
      shiftKey: event.shiftKey
    }
  }

  const handleCheckForUpdates = (): void => {
    const modifiers = updateCheckModifiersRef.current
    updateCheckModifiersRef.current = NO_UPDATE_CHECK_MODIFIERS
    void window.api.updater.check(getUpdateCheckClickOptions(modifiers))
  }

  const manualUpdates =
    !isRemoteWebClientLocation() && updatesManuallyOnLinux(window.api.platform?.get?.()?.platform)

  // Dividers that only the standalone Help menu shows.
  const innerSeparator = dividers === 'default' ? <DropdownMenuSeparator /> : null

  return (
    <>
      <DropdownMenuItem onSelect={openShortcutsSettings}>
        <Keyboard className="size-3.5" />
        {t('auto.components.sidebar.SidebarSettingsHelpMenu.e565171a7c', 'Keyboard Shortcuts')}
      </DropdownMenuItem>
      {dividers === 'default' ? (
        <>
          {innerSeparator}
          <QuickTipsMenuItemContent milestones={milestones} />
        </>
      ) : null}
      <DropdownMenuSeparator />
      {manualUpdates ? (
        <DropdownMenuItem onSelect={() => void window.api.shell.openUrl(KNOTPORT_DOWNLOADS_URL)}>
          <ExternalLink className="size-3.5" />
          {t('helpMenu.downloadUpdates', 'Download Updates')}
        </DropdownMenuItem>
      ) : (
        <DropdownMenuItem
          disabled={updateStatus.state === 'checking' || updateStatus.state === 'downloading'}
          onPointerDown={handleCheckForUpdatesPointerDown}
          onSelect={handleCheckForUpdates}
          title={updateCheckHint}
        >
          {updateStatus.state === 'checking' ? (
            <Loader2 className="size-3.5 animate-spin" />
          ) : (
            <RefreshCw className="size-3.5" />
          )}
          {t('auto.components.sidebar.SidebarSettingsHelpMenu.29c56f30ee', 'Check for Updates')}
        </DropdownMenuItem>
      )}
      {innerSeparator}
      <DropdownMenuItem onSelect={onRestartKnotport} disabled={isRestartingKnotport}>
        <RotateCw className="size-3.5" />
        {t('auto.components.sidebar.SidebarSettingsHelpMenu.ad3d3ed7f1', 'Restart Knotport')}
      </DropdownMenuItem>
    </>
  )
}
