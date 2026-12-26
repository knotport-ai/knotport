import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { useAppStore } from '@/store/index'
import { AccountSignInAction } from './AccountSignInAction'

/**
 * A signed-out page's own way in: why the page needs an account, then a button that signs in or creates one right
 * away instead of sending the user to Settings. Builds without sign-in say so in place of the button.
 */
export function SignedOutAccountGuide({
  message,
  align = 'start',
  variant = 'default',
  showMethods = false,
  className,
  children
}: {
  message?: React.ReactNode
  align?: 'start' | 'center'
  /** A tonal button where another sign-in button already leads, such as a sidebar page above the account card. */
  variant?: 'default' | 'secondary-pill'
  /** List the sign-in methods under the button. */
  showMethods?: boolean
  className?: string
  /** Other ways forward that work without an account, under the button. */
  children?: React.ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  const configured = useAppStore((state) => state.knotportProfileAuthStatus?.configured)
  const reconnect = useAppStore(
    (state) => state.knotportProfileAuthStatus?.state === 'reconnect-required'
  )
  const centered = align === 'center'
  return (
    <div
      data-signed-out-account-guide=""
      className={cn(
        'flex flex-col gap-2',
        centered ? 'items-center text-center' : 'items-start',
        className
      )}
    >
      {message ? <p className="text-xs text-pretty text-muted-foreground">{message}</p> : null}
      {configured === false ? (
        <p className="text-xs text-muted-foreground">
          {t(
            'auto.components.settings.knotportAccount.unavailable',
            'Knotport sign-in is unavailable in this build.'
          )}
        </p>
      ) : (
        <AccountSignInAction
          size="sm"
          variant={variant}
          disabled={configured !== true}
          className={cn('gap-1.5', centered ? 'items-center' : 'items-start')}
          noticeClassName={centered ? 'justify-center' : undefined}
          hint={
            showMethods ? (
              <p className="text-[11px] text-muted-foreground">
                {t('accountInvite.methods', 'Google, Apple, GitHub or email')}
              </p>
            ) : undefined
          }
        >
          {reconnect
            ? t('accountInvite.reconnectTitle', 'Sign in again')
            : t('accountInvite.signInOrCreate', 'Sign in or create account')}
        </AccountSignInAction>
      )}
      {children}
    </div>
  )
}
