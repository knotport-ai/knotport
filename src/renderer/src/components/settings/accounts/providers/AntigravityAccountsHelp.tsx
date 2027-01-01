import { useTranslate } from '@/i18n/use-translate'
import { SkeletonText } from '../../../ui/skeleton'
import type { AntigravityChatSignInControls } from '../../../provider-accounts/use-antigravity-chat-sign-in'
import { useRememberedRowCount } from '../../section-layout/use-remembered-row-count'

/** How to add another account, under the Accounts heading: bars while the accounts are first read, if
 *  it showed last time. */
export function AntigravityAccountsHelp({
  loading,
  unanswered = false,
  answered,
  addsAccount,
  signIn,
  alert
}: {
  loading: boolean
  /** Their first read failed, so the line keeps the place its bars held, unseen. */
  unanswered?: boolean
  /** The accounts are read, and no running sign-in stands in for them. */
  answered: boolean
  addsAccount: boolean
  signIn: AntigravityChatSignInControls | undefined
  /** Why the last sign-in failed, in place of the help. */
  alert: React.ReactNode
}): React.JSX.Element | null {
  const t = useTranslate()
  const places = useRememberedRowCount('accounts:antigravity:help', answered, addsAccount ? 1 : 0)
  if (!addsAccount && !((loading || unanswered) && places === 1)) {
    return null
  }
  const help = signIn
    ? t(
        'accounts.antigravity.addAccountInApp',
        'Sign in to another Google account. Both stay saved here to switch between.'
      )
    : t(
        'accounts.antigravity.addAccountHelp',
        'To add an account, run /logout in agy, sign in again, then Save it here.'
      )
  if (unanswered && !addsAccount) {
    return (
      <p aria-hidden className="invisible text-xs">
        {help}
      </p>
    )
  }
  return (
    <p className="text-xs text-muted-foreground">
      {loading ? <SkeletonText>{help}</SkeletonText> : (alert ?? help)}
    </p>
  )
}
