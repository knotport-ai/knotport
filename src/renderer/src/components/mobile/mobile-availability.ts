import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { MOBILE_PHONE_COMING_SOON } from '@/constants/mobile-phone'

export function canPairMobile(): boolean {
  return !MOBILE_PHONE_COMING_SOON && supportsMobilePage()
}

/** The browser bridge supplies placeholders, even when a desktop profile opted in. */
export function supportsMobilePage(): boolean {
  return (
    !isWebClientLocation() &&
    (typeof window === 'undefined' || window.api?.mobile?.canPair === true)
  )
}
