import React from 'react'
import { Smartphone } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import { Popover, PopoverTrigger } from '@/components/ui/popover'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { canPairMobile } from '@/components/mobile/mobile-availability'
import { usePairedMobileDevices } from '@/components/mobile/paired-mobile-devices'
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

function PhoneRailIcon({ paired }: { paired: boolean }): React.JSX.Element {
  return (
    <>
      <svg
        data-phone-rail-icon=""
        width="24"
        height="24"
        viewBox="0 0 24 24"
        fill="none"
        aria-hidden
        className="motion-safe:group-hover/phone-rail:-translate-y-[0.5px] motion-safe:group-active/phone-rail:scale-[0.96] forced-colors:hidden"
      >
        <rect
          x="4.5"
          y="3.25"
          width="13.15"
          height="17.65"
          rx="4.4"
          stroke="currentColor"
          strokeWidth="1.85"
        />
        <path
          d="M9.75 6.05h2.65m-3.37 8.13q2.04 2.35 4.08 0"
          stroke="currentColor"
          strokeWidth="1.38"
          strokeLinecap="round"
        />
        <circle cx="8.74" cy="11.78" r="1.02" fill="currentColor" />
        <circle cx="13.41" cy="11.78" r="1.02" fill="currentColor" />
        <path
          d="M18.6 4.04a2.5 2.5 0 0 1 1.77 1.77m-.78-4.11a5.1 5.1 0 0 1 3.14 3.3"
          stroke="currentColor"
          strokeWidth="1.36"
          strokeLinecap="round"
        />
        {paired && (
          <circle
            data-phone-paired-indicator=""
            cx="22"
            cy="19"
            r="1.75"
            fill="var(--status-success)"
          />
        )}
      </svg>
      <Smartphone
        size={APP_RAIL_ICON_SIZE}
        strokeWidth={APP_RAIL_ICON_STROKE_WIDTH}
        className="hidden forced-colors:block"
        aria-hidden
      />
    </>
  )
}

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
  const { hasPairedDevice } = usePairedMobileDevices()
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
              icon={<PhoneRailIcon paired={hasPairedDevice} />}
              label={label}
              pressed={open}
              aria-expanded={open}
              aria-controls={open ? PHONE_PAIRING_POPOVER_ID : undefined}
              tabStop={tabStop}
              className="group/phone-rail motion-safe:[&>svg]:transition-[opacity,translate,scale]"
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
