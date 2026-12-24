import { useAppStore } from '@/store'
import { canPairMobile } from '../mobile-availability'
import { usePhonePairingPopoverOpen } from './phone-pairing-popover-store'

/**
 * Hidden where this host cannot pair (web clients, builds without the bridge). The Mobile setting can hide it, but an
 * explicit open (Cmd-J, a pairing toast) still shows it so the popover has its anchor.
 */
export function usePhonePairingButtonShown(): boolean {
  const showSetting = useAppStore((s) => s.settings?.showMobileButton !== false)
  const open = usePhonePairingPopoverOpen()
  return canPairMobile() && (showSetting || open)
}
