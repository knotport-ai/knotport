import React from 'react'
import { selectStatusStripShown } from '@/app-shell/chrome/status-strip-shown'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import { Popover, PopoverAnchor, PopoverTrigger } from '@/components/ui/popover'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { usePairedMobileDevices } from '@/components/mobile/paired-mobile-devices'
import {
  PHONE_PAIRING_POPOVER_ID,
  PhonePairingPopoverContent
} from '@/components/mobile/popover/PhonePairingPopover'
import { usePhonePairingButtonShown } from '@/components/mobile/popover/use-phone-pairing-button-shown'
import {
  setPhonePairingPopoverOpen,
  usePhonePairingPopoverOpen
} from '@/components/mobile/popover/phone-pairing-popover-store'
import { useRailItemFocusHandoff } from './use-rail-item-focus-handoff'
import { PhonePairingIcon } from '@/components/mobile/popover/PhonePairingIcon'
import { AppRailButton } from './AppRailButton'

/** The Phone button lives in the status strip; the rail carries it only while the status bar is turned off. */
export function usePhoneRailButtonShown(): boolean {
  const statusBarVisible = useAppStore((s) => s.statusBarVisible)
  return usePhonePairingButtonShown() && !statusBarVisible
}

/** Phone pairing in the rail's bottom cluster: opens a compact anchored popover beside live chat, not a page. */
export function PhoneRailButton({ tabStop }: { tabStop: boolean }): React.JSX.Element {
  const t = useTranslate()
  const open = usePhonePairingPopoverOpen()
  const { hasPairedDevice } = usePairedMobileDevices()
  const buttonRef = React.useRef<HTMLButtonElement | null>(null)
  // The Mobile setting can hide the button while it has focus.
  useRailItemFocusHandoff(buttonRef)
  const label = t('components.mobile.popover.title', 'Pair phone')
  return (
    <Popover open={open} onOpenChange={setPhonePairingPopoverOpen}>
      <Tooltip>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <AppRailButton
              ref={buttonRef}
              itemId="phone"
              icon={<PhonePairingIcon paired={hasPairedDevice} size={20} />}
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

/** Cmd-J and the pairing toasts can ask for the popover while the strip is folded away; it then opens beside the account button. */
export function FoldedPhonePairingPopover(): React.JSX.Element | null {
  const open = usePhonePairingPopoverOpen()
  const folded = useAppStore((s) => s.statusBarVisible && !selectStatusStripShown(s))
  const available = usePhonePairingButtonShown()
  if (!open || !folded || !available) {
    return null
  }
  return (
    <Popover open onOpenChange={setPhonePairingPopoverOpen}>
      <PopoverAnchor asChild>
        <span aria-hidden className="pointer-events-none absolute inset-0" />
      </PopoverAnchor>
      <PhonePairingPopoverContent />
    </Popover>
  )
}
