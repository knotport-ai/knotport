import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '../ui/button'
import { translate } from '@/i18n/i18n'
import { useTranslate } from '@/i18n/use-translate'
import { useMountedRef } from '@/hooks/useMountedRef'
import { cn } from '@/lib/class-names'
import { useAppStore } from '../../store/index'

async function copySignInLink(link: string): Promise<void> {
  try {
    await window.api.ui.writeClipboardText(link)
    toast.success(translate('auto.components.KnotportSignInProgress.copied', 'Sign-in link copied'))
  } catch (error) {
    console.warn('Could not copy the Knotport sign-in link:', error)
    toast.error(
      translate('auto.components.KnotportSignInProgress.copyFailed', 'Could not copy the link.')
    )
  }
}

export function KnotportSignInButton({
  children,
  disabled,
  onConnected,
  onStart,
  onSettled,
  ...props
}: Omit<React.ComponentProps<typeof Button>, 'onClick' | 'type'> & {
  onConnected?: () => void
  /** Runs when this button starts a sign-in. */
  onStart?: () => void
  /** Runs once the sign-in this button started ends, whether or not it connected. */
  onSettled?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const connect = useAppStore((state) => state.connectCurrentKnotportProfile)
  const signingIn = useAppStore((state) => Boolean(state.knotportProfileSignInProgress))
  const mountedRef = useMountedRef()
  return (
    <Button
      {...props}
      type="button"
      disabled={disabled || signingIn}
      onClick={() => {
        onStart?.()
        void connect().then((result) => {
          if (!mountedRef.current) {
            return
          }
          onSettled?.()
          if (result?.status === 'connected') {
            onConnected?.()
          }
        })
      }}
    >
      {signingIn ? (
        <>
          <Loader2 className="animate-spin" />
          {t('auto.components.KnotportSignInProgress.signingIn', 'Signing in…')}
        </>
      ) : (
        children
      )}
    </Button>
  )
}

export function KnotportSignInWaitNotice({
  className,
  cancelLabel
}: {
  className?: string
  cancelLabel?: string
}): React.JSX.Element | null {
  const t = useTranslate()
  const link = useAppStore((state) => state.knotportProfileSignInProgress?.link)
  if (!link) {
    return null
  }
  return (
    <div
      role="status"
      className={cn(
        'flex flex-wrap items-center gap-x-0.5 text-xs text-muted-foreground',
        className
      )}
    >
      <span className="pr-2">
        {t(
          'auto.components.KnotportSignInProgress.finishInBrowser',
          'Finish in your browser: sign in or create an account.'
        )}
      </span>
      <span aria-hidden>·</span>
      <Button type="button" variant="link" size="xs" onClick={() => void copySignInLink(link)}>
        {t('auto.components.KnotportSignInProgress.copyLink', 'Copy sign-in link')}
      </Button>
      <span aria-hidden>·</span>
      <Button
        type="button"
        variant="link"
        size="xs"
        onClick={() => void window.api.knotportProfiles.cancelSignIn().catch(() => {})}
      >
        {cancelLabel ?? t('auto.components.KnotportSignInProgress.cancel', 'Cancel')}
      </Button>
    </div>
  )
}
