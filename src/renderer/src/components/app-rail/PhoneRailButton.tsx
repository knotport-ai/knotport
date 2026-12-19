import React from 'react'
import { Smartphone } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import { Popover, PopoverTrigger } from '@/components/ui/popover'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { canPairMobile } from '@/components/mobile/mobile-availability'
import {
  PHONE_PAIRING_POPOVER_ID,
  PhonePairingPopoverContent
} from '@/components/mobile/popover/PhonePairingPopover'
import {
  setPhonePairingPopoverOpen,
  usePhonePairingPopoverOpen
} from '@/components/mobile/popover/phone-pairing-popover-store'
import {
  APP_RAIL_ICON_SIZE,
  APP_RAIL_ICON_STROKE_WIDTH,
  APP_RAIL_ITEM_ATTRIBUTE,
  AppRailButton
} from './AppRailButton'

/**
 * Hidden where this host cannot pair (web clients, builds without the bridge). The Mobile setting can hide it, but an
 * explicit open (Cmd-J, a pairing toast) still shows it so the popover has its anchor.
 */
export function usePhoneRailButtonShown(): boolean {
  const showSetting = useAppStore((s) => s.settings?.showMobileButton !== false)
  const open = usePhonePairingPopoverOpen()
  return canPairMobile() && (showSetting || open)
}

/** Phone pairing in the rail's bottom cluster: opens a compact anchored popover beside live chat, not a page. */
export function PhoneRailButton({ tabStop }: { tabStop: boolean }): React.JSX.Element {
  const t = useTranslate()
  const open = usePhonePairingPopoverOpen()
  const buttonRef = React.useRef<HTMLButtonElement | null>(null)
  // Hiding the button (the Mobile setting) can remove the focused tile; hand focus to the account button below it.
  React.useLayoutEffect(() => {
    const button = buttonRef.current
    return () => {
      if (!button || document.activeElement !== button) {
        return
      }
      button
        .closest('[role="toolbar"]')
        ?.querySelector<HTMLElement>(`[${APP_RAIL_ITEM_ATTRIBUTE}="account"]`)
        ?.focus({ preventScroll: true })
    }
  }, [])
  const label = t('components.mobile.popover.title', 'Pair phone')
  return (
    <Popover open={open} onOpenChange={setPhonePairingPopoverOpen}>
      <Tooltip>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <AppRailButton
              ref={buttonRef}
              itemId="phone"
              icon={
                <Smartphone
                  size={APP_RAIL_ICON_SIZE}
                  strokeWidth={APP_RAIL_ICON_STROKE_WIDTH}
                  aria-hidden
                />
              }
              label={label}
              pressed={open}
              aria-expanded={open}
              aria-controls={open ? PHONE_PAIRING_POPOVER_ID : undefined}
              tabStop={tabStop}
            />
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent side="right" sideOffset={6}>
          <span className="flex items-center gap-1.5">{label}</span>
        </TooltipContent>
      </Tooltip>
      {/* Radix mounts the content only while open, so the pairing session lives exactly as long as the popover. */}
      <PhonePairingPopoverContent />
    </Popover>
  )
}
