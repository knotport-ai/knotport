import { useEffect, useEffectEvent, useState } from 'react'
import { toast } from 'sonner'

/**
 * Says once that a `useCachedAsync` load failed, for a page that shows no error of its own. A failure
 * remembered from an earlier visit stays quiet; this visit's load answers for itself.
 */
export function useLoadFailureToast(error: unknown, message: (error: unknown) => string): void {
  const [remembered] = useState(error)
  const show = useEffectEvent((failure: unknown) => toast.error(message(failure)))
  useEffect(() => {
    if (error !== null && error !== remembered) {
      show(error)
    }
  }, [error, remembered])
}
