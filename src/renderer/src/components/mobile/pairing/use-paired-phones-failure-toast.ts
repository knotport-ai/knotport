import { useEffect } from 'react'
import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import type { PairedMobileDevice } from '../paired-mobile-devices'

// One toast for every view of the list, so Settings and the phone popover say it once between them.
const PAIRED_PHONES_FAILED_TOAST_ID = 'paired-phones-load-failed'

// The list a failure was last said over, for every view and across remounts. A failed read keeps the
// store's list as it was and a successful read replaces it, so the same list means the same failing
// streak: once dismissed, the toast stays away until a read succeeds and a later one fails.
let saidOver: readonly PairedMobileDevice[] | null = null

/**
 * Says once that the paired phones could not be read again while the ones last read stay on screen.
 * `shown` is the store's own list, as the views get it. With no phone to show, the failed state in the
 * list's place says it instead.
 */
export function usePairedPhonesFailureToast(
  failed: boolean,
  shown: readonly PairedMobileDevice[]
): void {
  const stale = failed && shown.length > 0 ? shown : null
  useEffect(() => {
    if (stale === null || stale === saidOver) {
      return
    }
    saidOver = stale
    toast.error(translate('emptyState.mobile.pairedPhonesFailed', 'Couldn’t load paired phones'), {
      id: PAIRED_PHONES_FAILED_TOAST_ID
    })
  }, [stale])
}
