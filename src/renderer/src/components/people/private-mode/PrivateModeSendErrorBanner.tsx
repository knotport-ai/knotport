import { useCallback } from 'react'
import { EmptyState } from '@/components/ui/EmptyState'
import { translate } from '@/i18n/i18n'
import { describeLoadFailure, type DescribedLoadFailure } from '@/lib/errors/describe-load-failure'

export function describePrivateModeSendFailure(err: unknown): DescribedLoadFailure {
  return describeLoadFailure(
    err,
    translate('emptyState.privateChat.messageNoun', 'message'),
    translate,
    {
      title: translate('emptyState.privateChat.sendFailed', 'Couldn’t send message'),
      preserveTitle: true,
      genericDescription: translate(
        'emptyState.privateChat.sendFailedDescription',
        'The message couldn’t be sent. Try again.'
      ),
      tooLargeDescription: translate(
        'emptyState.privateChat.tooLarge',
        'This message is too large to send.'
      )
    }
  )
}

/**
 * Shows the pane's plain error banner in place of a refused text send, so only the newest failure is
 * on screen, as with a single alert.
 */
export function useReplacingErrorBanner(
  setSendFailure: (failure: null) => void,
  setErrorBanner: (message: string) => void
): (message: string) => void {
  return useCallback(
    (message: string) => {
      setSendFailure(null)
      setErrorBanner(message)
    },
    [setErrorBanner, setSendFailure]
  )
}

export function PrivateModeSendErrorBanner({
  sendFailure,
  errorBanner
}: {
  sendFailure: DescribedLoadFailure | null
  errorBanner: string | null
}): React.JSX.Element | null {
  if (sendFailure) {
    // The pane's notice slot slides this open and shut, so the row adds no motion of its own.
    return (
      <div data-private-mode-error="" className="border-b border-border px-2">
        <EmptyState
          size="row"
          kind={sendFailure.kind}
          animate={false}
          title={sendFailure.title}
          description={sendFailure.description}
          details={sendFailure.details}
        />
      </div>
    )
  }
  if (errorBanner) {
    return (
      <div
        role="alert"
        data-private-mode-error=""
        className="border-b border-border bg-destructive/10 px-4 py-1.5 text-xs text-destructive"
      >
        {errorBanner}
      </div>
    )
  }
  return null
}
