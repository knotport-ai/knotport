import { useLayoutEffect, useRef } from 'react'
import { selectStatusStripShown } from '@/app-shell/chrome/status-strip-shown'
import { useAppStore } from '@/store'
import { useTranslate } from '@/i18n/use-translate'
import { Popover, PopoverTrigger } from '@/components/ui/popover'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { usePairedMobileDevices } from '@/components/mobile/paired-mobile-devices'
import { PhonePairingIcon } from '@/components/mobile/popover/PhonePairingIcon'
import {
  PHONE_PAIRING_POPOVER_ID,
  PhonePairingPopoverContent
} from '@/components/mobile/popover/PhonePairingPopover'
import {
  setPhonePairingPopoverOpen,
  usePhonePairingPopoverOpen
} from '@/components/mobile/popover/phone-pairing-popover-store'
import { usePhonePairingButtonShown } from '@/components/mobile/popover/use-phone-pairing-button-shown'
import { STATUS_BAR_CONTEXT_MENU_EXEMPT_PROPS } from './composition/status-bar-context-menu-policy'

/** Phone pairing beside the keep-awake face: opens the anchored pairing popover above the strip. */
export function PhoneStatusSegment(): React.JSX.Element | null {
  return usePhonePairingButtonShown() ? <PhoneStatusButton /> : null
}

function PhoneStatusButton(): React.JSX.Element {
  const t = useTranslate()
  const requested = usePhonePairingPopoverOpen()
  // Folded away with the sidebar, this button anchors nothing; the rail opens the popover instead (PhoneRailButton).
  const open = useAppStore(selectStatusStripShown) && requested
  const { hasPairedDevice } = usePairedMobileDevices()
  const buttonRef = useRef<HTMLButtonElement | null>(null)
  // Hiding the button (the Mobile setting) can remove the focused control; hand focus to the next one in the strip.
  useLayoutEffect(() => {
    const button = buttonRef.current
    return () => {
      if (!button || document.activeElement !== button) {
        return
      }
      const controls = Array.from(
        button.closest('[data-knotport-status-bar]')?.querySelectorAll('button') ?? []
      )
      const index = controls.indexOf(button)
      ;(controls[index + 1] ?? controls[index - 1])?.focus({ preventScroll: true })
    }
  }, [])
  const label = t('components.mobile.popover.title', 'Pair phone')
  return (
    <Popover open={open} onOpenChange={setPhonePairingPopoverOpen}>
      <Tooltip>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <button
              ref={buttonRef}
              type="button"
              {...STATUS_BAR_CONTEXT_MENU_EXEMPT_PROPS}
              data-phone-status-button=""
              aria-label={label}
              aria-expanded={open}
              aria-pressed={open}
              aria-controls={open ? PHONE_PAIRING_POPOVER_ID : undefined}
              className="inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded text-muted-foreground outline-none transition-colors hover:bg-accent/70 hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring aria-expanded:bg-accent aria-expanded:text-foreground"
            >
              <PhonePairingIcon paired={hasPairedDevice} size={16} />
            </button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent side="top" sideOffset={6}>
          {label}
        </TooltipContent>
      </Tooltip>
      {/* Radix mounts the content only while open, so the pairing session lives exactly as long as the popover. */}
      <PhonePairingPopoverContent side="top" />
    </Popover>
  )
}
