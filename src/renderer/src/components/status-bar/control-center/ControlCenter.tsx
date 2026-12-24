import { useRef } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { Download, SunMoon } from 'lucide-react'
import { Smartphone } from '@/components/icons/motion-line-icons'
import { usePairedMobileDevices } from '@/components/mobile/paired-mobile-devices'
import { openPhonePairingPopover } from '@/components/mobile/popover/phone-pairing-popover-store'
import { usePhonePairingButtonShown } from '@/components/mobile/popover/use-phone-pairing-button-shown'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { CLOSE_ALL_CONTEXT_MENUS_EVENT } from '@/lib/overlay-interaction/close-all-context-menus'
import { DayNightMenuItem } from '@/components/theme/DayNightToggle'
import { useTranslate } from '@/i18n/use-translate'
import { StatusBarAttention, type StatusBarAttentionView } from '../attention/StatusBarAttention'
import { StatusBarResources, type StatusBarResourcesView } from '../composition/StatusBarResources'
import {
  STATUS_BAR_CONTEXT_MENU_EXEMPT_PROPS,
  shouldOpenStatusBarContextMenu
} from '../composition/status-bar-context-menu-policy'
import { StatusBarVisibilityMenu } from '../composition/StatusBarVisibilityMenu'
import {
  useStatusBarController,
  type StatusBarController
} from '../composition/use-status-bar-controller'
import { RAIL_POPOVER_PLACEMENT } from '../popover/status-popover-placement'
import { StatusPopoverMenuAction } from '../popover/status-popover-parts'
import { getUsageChipDescription } from '../usage/UsageErrorAlert'
import { providerPrimaryMaxUsed } from '../usage/usage-headline-sections'
import { limitDeadlines, usageLimitTitle } from '../usage/usage-limit-status'
import { UsageLimitHint } from '../usage/UsageLimitHint'
import { useUsageLimitFooter } from '../usage/usage-limit-footer'
import { formatUsagePercentageLabel } from '../usage/usage-percentage-label'
import { UsagePercentageDisplayChangeNotice } from '../usage/UsagePercentageDisplayChangeNotice'
import { useResetCountdownClock } from '../usage/useResetCountdownClock'
import { ControlCenterActionRow, ControlCenterRowIcon } from './ControlCenterRow'
import { ControlCenterButton } from './ControlCenterButton'
import { ControlCenterUsage } from './ControlCenterUsage'
import { KeepAwakeRow } from './KeepAwakeRow'
import { PhonePairingPanel } from './PhonePairingPanel'
import { ResourcesRow } from './ResourcesRow'
import { useComputerAwakeAvailable } from './use-computer-awake'

/**
 * Usage, phone, keep awake, resources and updates behind one rail button. Panels opened from its rows take its place
 * beside the same button. A right-click chooses which of them it tracks.
 */
export function ControlCenter({ tabStop }: { tabStop: boolean }): React.JSX.Element {
  // Memoized labels still need to follow language changes.
  useTranslation()
  const controller = useStatusBarController()
  const buttonRef = useRef<HTMLButtonElement>(null)
  const footer = useUsageLimitFooter()
  const {
    handleUsageMenuOpenChange,
    hasVisibleUsageMeters,
    ownerUsage,
    rosterProviders,
    setMenuOpen,
    setMenuPoint
  } = controller
  return (
    <div
      className="relative flex shrink-0"
      onContextMenuCapture={(event) => {
        if (!shouldOpenStatusBarContextMenu(event.target)) {
          return
        }
        // Close peer menus and anchor at the cursor so repeated right-clicks reposition the menu.
        event.preventDefault()
        window.dispatchEvent(new Event(CLOSE_ALL_CONTEXT_MENUS_EVENT))
        const bounds = event.currentTarget.getBoundingClientRect()
        setMenuPoint({ x: event.clientX - bounds.left, y: event.clientY - bounds.top })
        setMenuOpen(true)
      }}
    >
      <UsagePercentageDisplayChangeNotice hasVisibleUsageMeters={hasVisibleUsageMeters}>
        <StatusBarAttention anchorRef={buttonRef}>
          {(attention) => (
            <StatusBarResources
              showResourceUsage={controller.showResourceUsage}
              showPorts={controller.showPorts}
              showSsh={controller.showSsh}
              anchorRef={buttonRef}
            >
              {(resources) => (
                <ControlCenterMenu
                  controller={controller}
                  buttonRef={buttonRef}
                  tabStop={tabStop}
                  attention={attention}
                  resources={resources}
                />
              )}
            </StatusBarResources>
          )}
        </StatusBarAttention>
      </UsagePercentageDisplayChangeNotice>
      <PhonePairingPanel anchorRef={buttonRef} />
      <StatusBarVisibilityMenu controller={controller} />
      {/* A short word on a provider that just ran out, beside the chat's own way past the limit. */}
      {footer && hasVisibleUsageMeters
        ? createPortal(
            <UsageLimitHint
              recentSwitch={ownerUsage.rateLimits.recentLimitSwitch}
              providers={rosterProviders}
              onOpen={() => handleUsageMenuOpenChange(true)}
            />,
            footer
          )
        : null}
    </div>
  )
}

function ControlCenterMenu({
  controller,
  buttonRef,
  tabStop,
  attention,
  resources
}: {
  controller: StatusBarController
  buttonRef: React.RefObject<HTMLButtonElement | null>
  tabStop: boolean
  attention: StatusBarAttentionView
  resources: StatusBarResourcesView
}): React.JSX.Element {
  const t = useTranslate()
  const {
    handleManageAccounts,
    handleUsageDetails,
    handleUsageMenuOpenChange,
    remoteOwner,
    rosterProviders,
    showResourceUsage,
    usageMenuFocusHandoff,
    usageMenuOpen,
    usagePercentageDisplay
  } = controller
  const phoneAvailable = usePhonePairingButtonShown()
  const awakeAvailable = useComputerAwakeAvailable()
  const { devices, hasPairedDevice } = usePairedMobileDevices()
  // The panel a row asked for. It opens once this menu has let go of focus, so the two never fight over it.
  const nextPanel = useRef<(() => void) | null>(null)
  const hand = (open: () => void) => (): void => {
    nextPanel.current = open
  }
  const now = useResetCountdownClock(rosterProviders.flatMap(limitDeadlines))
  const highest = Math.max(-1, ...rosterProviders.map((p) => providerPrimaryMaxUsed(p, t)))
  const usageNotes = rosterProviders.flatMap(
    (p) => usageLimitTitle(p, now, t) ?? getUsageChipDescription(p, t) ?? []
  )
  return (
    <DropdownMenu open={usageMenuOpen} onOpenChange={handleUsageMenuOpenChange} modal={false}>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <ControlCenterButton
              ref={buttonRef}
              tabStop={tabStop}
              attention={attention.notice?.needsAttention === true || resources.warning !== ''}
              descriptions={[
                ...(highest < 0
                  ? []
                  : [formatUsagePercentageLabel(highest, usagePercentageDisplay, t)]),
                ...(phoneAvailable && hasPairedDevice
                  ? [t('controlCenter.phonePaired', 'Phone paired')]
                  : []),
                ...usageNotes,
                ...(attention.notice ? [attention.notice.label] : []),
                ...(resources.warning ? [resources.warning] : [])
              ]}
            />
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent side="right" sideOffset={6}>
          {t('controlCenter.title', 'Control center')}
          {remoteOwner ? ` · ${remoteOwner.label}` : null}
        </TooltipContent>
      </Tooltip>
      <DropdownMenuContent
        {...STATUS_BAR_CONTEXT_MENU_EXEMPT_PROPS}
        {...RAIL_POPOVER_PLACEMENT}
        variant="picker"
        surface="status"
        aria-label={t('controlCenter.title', 'Control center')}
        className="w-[300px] max-w-[calc(100vw-1rem)]"
        onPointerDownOutside={usageMenuFocusHandoff.onPointerDownOutside}
        onCloseAutoFocus={(event) => {
          const open = nextPanel.current
          nextPanel.current = null
          if (open) {
            event.preventDefault()
            open()
          } else {
            usageMenuFocusHandoff.onCloseAutoFocus(event)
          }
        }}
      >
        <ControlCenterUsage controller={controller} />
        <DropdownMenuSeparator />
        <div className="flex flex-col">
          {phoneAvailable ? (
            <ControlCenterActionRow
              rowId="phone"
              icon={<Smartphone size={15} aria-hidden />}
              title={t('controlCenter.phone', 'Phone')}
              on={hasPairedDevice}
              onSelect={hand(() => openPhonePairingPopover(hasPairedDevice ? 'paired' : 'pair'))}
              status={
                hasPairedDevice ? (
                  <>
                    <span aria-hidden className="size-1.5 rounded-full bg-status-success" />
                    {t('components.mobile.popover.pairedCount', '{{count}} paired', {
                      count: devices.length
                    })}
                  </>
                ) : (
                  t('controlCenter.phoneNotPaired', 'Not paired')
                )
              }
            />
          ) : null}
          {awakeAvailable ? <KeepAwakeRow /> : null}
          {resources.open ? (
            <ResourcesRow
              resources={resources}
              showMemory={showResourceUsage}
              onOpen={hand(resources.open)}
            />
          ) : null}
          <ControlCenterActionRow
            rowId="updates"
            icon={<Download className="size-[15px]" aria-hidden />}
            title={t('statusBar.attention.updates', 'Updates')}
            attention={attention.notice?.needsAttention}
            onSelect={attention.notice ? hand(attention.open) : undefined}
            status={
              attention.notice ? (
                <span className="truncate" title={attention.notice.label}>
                  {attention.notice.label}
                </span>
              ) : (
                t('controlCenter.noUpdates', 'Up to date')
              )
            }
          />
          <DayNightMenuItem
            icon={
              <ControlCenterRowIcon>
                <SunMoon className="size-[15px]" aria-hidden />
              </ControlCenterRowIcon>
            }
            tall
          />
        </div>
        <DropdownMenuSeparator />
        <div className="grid grid-cols-2 gap-1">
          <StatusPopoverMenuAction onSelect={handleUsageDetails}>
            {t('controlCenter.usageDetails', 'Usage details')}
          </StatusPopoverMenuAction>
          <StatusPopoverMenuAction onSelect={handleManageAccounts}>
            {t('controlCenter.manageAccounts', 'Manage accounts')}
          </StatusPopoverMenuAction>
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
