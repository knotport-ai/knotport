import React, { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { EmptyStateRetryIcon } from '@/components/ui/EmptyState'
import { useTranslate } from '@/i18n/use-translate'
import { runWithFinally } from '@/lib/run-with-finally'

const STATUS_RETRY_TIMEOUT_MS = 15_000

export function StatusRetryButton({
  onRetry
}: {
  onRetry: (signal: AbortSignal) => Promise<void>
}): React.JSX.Element {
  const t = useTranslate()
  const [isRetrying, setIsRetrying] = useState(false)
  const [showSpinner, setShowSpinner] = useState(false)
  const retryControllerRef = useRef<AbortController | null>(null)
  const isMountedRef = useRef(false)
  useEffect(() => {
    isMountedRef.current = true
    return () => {
      isMountedRef.current = false
      retryControllerRef.current?.abort()
    }
  }, [])
  useEffect(() => {
    if (!isRetrying) {
      setShowSpinner(false)
      return
    }
    const timer = window.setTimeout(() => setShowSpinner(true), 1_000)
    return () => window.clearTimeout(timer)
  }, [isRetrying])

  const handleRetry = async (): Promise<void> => {
    if (isRetrying) {
      return
    }
    const controller = new AbortController()
    retryControllerRef.current = controller
    const timeout = window.setTimeout(() => controller.abort(), STATUS_RETRY_TIMEOUT_MS)
    setIsRetrying(true)
    await runWithFinally(
      async () => {
        try {
          await onRetry(controller.signal)
        } catch (error) {
          if (!isMountedRef.current) {
            return
          }
          // Report retry failures without leaving the warning unusable through an unhandled click rejection.
          console.warn('[SourceControl] status retry failed', error)
          toast.error(
            t(
              'auto.components.right.sidebar.SourceControl.97e7124eac',
              'Could not refresh Source Control. Try again.'
            )
          )
        }
      },
      () => {
        window.clearTimeout(timeout)
        if (retryControllerRef.current === controller) {
          retryControllerRef.current = null
        }
        if (isMountedRef.current) {
          setIsRetrying(false)
        }
      }
    )
  }

  // The empty states' Try again, on this button's timing: off at once, turning only after a second.
  return (
    <Button
      type="button"
      variant="ghost"
      size="xs"
      disabled={isRetrying}
      aria-busy={showSpinner || undefined}
      onClick={() => void handleRetry()}
    >
      <EmptyStateRetryIcon busy={showSpinner} />
      <span>{t('emptyState.retry', 'Try again')}</span>
    </Button>
  )
}
