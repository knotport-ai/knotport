import { IdCard, Loader2, Lock, RefreshCw } from 'lucide-react'
import { EditorialProfileDossier } from '@/components/knotport-profiles/EditorialProfileDossier'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type { ContactProfileDetails } from '../../../../shared/conversations/people'
import type { ContactView } from './people-view-model'

export type ContactProfileLoadState =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'loaded'; profile: ContactProfileDetails }
  | { kind: 'error'; message: string }

export function ContactDetailsProfileCardTab({
  contact,
  state,
  onRetry
}: {
  contact: ContactView
  state: ContactProfileLoadState
  onRetry: () => void
}): React.JSX.Element {
  const t = useTranslate()

  if (state.kind === 'idle' || state.kind === 'loading') {
    return (
      <div
        data-contact-profile-loading=""
        className="flex flex-col items-center justify-center gap-2 py-8 text-center text-xs text-muted-foreground"
      >
        <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />
        <span>{t('people.details.loadingCard', 'Loading profile card…')}</span>
      </div>
    )
  }

  if (state.kind === 'error') {
    return (
      <div
        data-contact-profile-error=""
        className="flex flex-col items-center justify-center gap-2.5 rounded-lg border border-border/60 bg-muted/25 px-4 py-6 text-center"
      >
        <p className="text-xs font-medium text-foreground">
          {t('people.details.cardLoadFailed', 'Can’t load profile card right now')}
        </p>
        <p className="text-2xs text-muted-foreground">{state.message}</p>
        <Button type="button" variant="outline" size="xs" onClick={onRetry}>
          <RefreshCw className="size-3" />
          {t('people.details.retry', 'Retry')}
        </Button>
      </div>
    )
  }

  const { profile } = state
  if (!profile.cardAccess) {
    return (
      <div
        data-contact-profile-private=""
        className="flex flex-col items-center justify-center gap-2 rounded-lg border border-border/60 bg-muted/25 px-4 py-7 text-center"
      >
        <span className="grid size-8 place-items-center rounded-full bg-muted text-muted-foreground">
          <Lock className="size-3.5" aria-hidden="true" />
        </span>
        <p className="text-xs font-semibold text-foreground">
          {t('people.details.cardPrivateTitle', 'Profile card isn’t shared')}
        </p>
        <p className="max-w-[230px] text-2xs leading-4 text-muted-foreground">
          {t(
            'people.details.cardPrivateDescription',
            '{{name}} hasn’t shared their profile card with you.',
            { name: contact.name }
          )}
        </p>
      </div>
    )
  }

  const card = profile.profileCard
  const bio = card?.bio?.trim() || profile.about?.trim() || contact.description?.trim() || null
  const headline = card?.headline?.trim() || null
  const topics = card?.focusAreas ?? []
  const style = card?.workingStyle ?? []
  const workingOnGroups = card?.workingOnGroups ?? []
  const hasMetadata = Boolean(profile.location || profile.timeZone || profile.website)
  const hasAnyProfileContent = Boolean(
    card ||
    bio ||
    topics.length > 0 ||
    style.length > 0 ||
    workingOnGroups.length > 0 ||
    hasMetadata
  )

  if (!hasAnyProfileContent) {
    return (
      <div
        data-contact-profile-empty=""
        className="flex flex-col items-center justify-center gap-2 rounded-lg border border-border/60 bg-muted/25 px-4 py-7 text-center"
      >
        <span className="grid size-8 place-items-center rounded-full bg-muted text-muted-foreground">
          <IdCard className="size-3.5" aria-hidden="true" />
        </span>
        <p className="text-xs font-semibold text-foreground">
          {t('people.details.cardEmptyTitle', 'No profile card yet')}
        </p>
        <p className="max-w-[230px] text-2xs leading-4 text-muted-foreground">
          {t(
            'people.details.cardEmptyDescription',
            '{{name}} hasn’t added profile card details yet.',
            { name: contact.name }
          )}
        </p>
      </div>
    )
  }

  return (
    <div data-contact-profile-card-view="">
      <EditorialProfileDossier
        showHeader={false}
        compact
        showPrivateEvidence={false}
        displayName={profile.displayName || contact.name}
        publicHandle={profile.knotportId ?? contact.handle?.replace(/^@/, '') ?? null}
        avatar={profile.avatar}
        headline={headline}
        bio={bio}
        focusAreas={topics}
        workingStyle={style}
        workingOnGroups={workingOnGroups}
        builtBy={card?.builtBy}
        location={profile.location}
        timeZone={profile.timeZone}
        website={profile.website}
      />
    </div>
  )
}
