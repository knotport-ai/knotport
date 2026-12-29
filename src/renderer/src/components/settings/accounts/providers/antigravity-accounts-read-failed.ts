import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'

const READ_FAILED_TOAST = 'agy-accounts-read-failed'

/**
 * Logs why a read of agy's accounts failed and, with cards on screen, says so in a toast in plain
 * words, keeping the cards: true then. Without cards the failed state says it in their place.
 */
export function sayReadFailed(cause: unknown, cardsShown: boolean): boolean {
  console.error('[accounts] agy accounts failed to load', cause)
  if (!cardsShown) {
    return false
  }
  toast.error(
    translate('emptyState.settings.agyAccountsLoadFailed', 'Couldn’t load agy accounts'),
    {
      id: READ_FAILED_TOAST
    }
  )
  return true
}
