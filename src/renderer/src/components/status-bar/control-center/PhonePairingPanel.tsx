import type { RefObject } from 'react'
import { Popover, PopoverAnchor } from '@/components/ui/popover'
import { PhonePairingPopoverContent } from '@/components/mobile/popover/PhonePairingPopover'
import {
  setPhonePairingPopoverOpen,
  usePhonePairingPopoverOpen
} from '@/components/mobile/popover/phone-pairing-popover-store'
import { usePhonePairingButtonShown } from '@/components/mobile/popover/use-phone-pairing-button-shown'
import { useAnchorFocusReturn } from '../popover/use-anchor-focus-return'

/** Phone pairing in the control center's place, for its Phone tile, Cmd-J and the pairing toasts. */
export function PhonePairingPanel({
  anchorRef
}: {
  anchorRef: RefObject<HTMLButtonElement | null>
}): React.JSX.Element | null {
  const open = usePhonePairingPopoverOpen()
  const available = usePhonePairingButtonShown()
  const focusReturn = useAnchorFocusReturn(anchorRef)
  if (!available) {
    return null
  }
  return (
    <Popover open={open} onOpenChange={setPhonePairingPopoverOpen}>
      <PopoverAnchor virtualRef={anchorRef} />
      {/* Radix mounts the content only while open, so the pairing session lives exactly as long as the popover. */}
      <PhonePairingPopoverContent {...focusReturn} />
    </Popover>
  )
}
