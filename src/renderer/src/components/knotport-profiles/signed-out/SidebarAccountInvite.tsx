import { useId, useMemo, useState } from 'react'
import { LogIn, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import { AccountBenefitList } from './AccountBenefitList'
import { AccountSignInAction } from './AccountSignInAction'
import {
  isSidebarAccountInviteDismissed,
  rememberSidebarAccountInviteDismissed
} from './sidebar-account-invite-dismissal'
import { useSignedOutAccountReason, type SignedOutAccountReason } from './signed-out-account-state'

// Short windows keep the title and the button; the subtitle, benefits and methods give the list its room back.
const DETAILS = '[@media(max-height:760px)]:hidden'

/**
 * The foot of the sidebar while the profile is signed out: what an account adds and one way in. Hidden, it leaves
 * a Sign in pill in the status strip's place. It sits inside the sidebar so it folds with it.
 */
export function SidebarAccountInvite(): React.JSX.Element | null {
  const reason = useSignedOutAccountReason()
  const profileId = useAppStore((state) => state.knotportProfileAuthStatus?.activeProfileId ?? null)
  const [dismissedNow, setDismissedNow] = useState<string | null>(null)
  const dismissedBefore = useMemo(
    () => (profileId ? isSidebarAccountInviteDismissed(profileId) : false),
    [profileId]
  )
  if (!reason || !profileId) {
    return null
  }
  if (dismissedBefore || dismissedNow === profileId) {
    return <SidebarSignInPill reason={reason} />
  }
  return (
    <SidebarAccountCard
      reason={reason}
      onDismiss={() => {
        rememberSidebarAccountInviteDismissed(profileId)
        setDismissedNow(profileId)
      }}
    />
  )
}

function SidebarAccountCard({
  reason,
  onDismiss
}: {
  reason: SignedOutAccountReason
  onDismiss: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const titleId = useId()
  return (
    <section
      aria-labelledby={titleId}
      data-sidebar-account-invite="card"
      className="mx-2 mb-3 shrink-0 rounded-xl bg-(--sidebar-glass) px-3 pt-2 pb-3"
    >
      <div className="flex items-center gap-2">
        <h2 id={titleId} className="min-w-0 flex-1 text-[13px] leading-5 font-medium">
          {reason === 'reconnect'
            ? t('accountInvite.reconnectTitle', 'Sign in again')
            : t('accountInvite.title', 'Sign in to Knotport')}
        </h2>
        <Button
          type="button"
          variant="ghost-muted"
          size="icon-xs"
          className="-mr-1.5"
          aria-label={t('accountInvite.hide', 'Hide account card')}
          onClick={onDismiss}
        >
          <X aria-hidden className="size-3.5" />
        </Button>
      </div>
      <div className={DETAILS}>
        <p className="text-xs text-pretty text-muted-foreground">
          {t('accountInvite.subtitle', 'Local bots keep working. An account adds:')}
        </p>
        <AccountBenefitList className="mt-2.5" />
      </div>
      <AccountSignInAction
        size="sm"
        className="mt-3"
        buttonClassName="w-full"
        noticeClassName="mt-1.5 justify-center text-center"
        hint={
          <p className={`mt-1.5 text-center text-[11px] text-muted-foreground ${DETAILS}`}>
            {t('accountInvite.methods', 'Google, Apple, GitHub or email')}
          </p>
        }
      >
        {t('accountInvite.signInOrCreate', 'Sign in or create account')}
      </AccountSignInAction>
    </section>
  )
}

function SidebarSignInPill({ reason }: { reason: SignedOutAccountReason }): React.JSX.Element {
  const t = useTranslate()
  return (
    <AccountSignInAction
      data-sidebar-account-invite="pill"
      variant="secondary-pill"
      size="pill"
      title={t('accountInvite.pillTitle', 'Sign in or create a Knotport account')}
      // The status strip's geometry, so the pill lines up with the composer's bottom row beside it.
      className="mx-2 mb-3 min-h-10 shrink-0 flex-col-reverse items-start justify-center gap-1"
      noticeClassName="px-1"
    >
      <LogIn aria-hidden />
      {reason === 'reconnect'
        ? t('accountInvite.reconnectTitle', 'Sign in again')
        : t('accountInvite.pill', 'Sign in')}
    </AccountSignInAction>
  )
}
