import { isWebClientLocation } from '@/app-shell/platform/web-client-location'

/** The browser bridge supplies placeholders, even when a desktop profile opted in. */
export function canPairMobile(): boolean {
  return (
    !isWebClientLocation() &&
    (typeof window === 'undefined' || window.api?.mobile?.canPair === true)
  )
}
