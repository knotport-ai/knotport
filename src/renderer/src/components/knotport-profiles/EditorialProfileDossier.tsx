import { useMemo } from 'react'
import { Clock, Globe, Lock, MapPin, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { uiDateTimeFormat } from '@/i18n/ui-intl-formatters'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { AvatarDescriptor } from '../../../../shared/conversations/people'
import type {
  LocalProfileCardBuiltBy,
  LocalProfileCardSourceAttribution,
  ProfileTopicGroup
} from '../../../../shared/knotport-profiles/local-profile-card'
import { EditorialProfileHeader } from './EditorialProfileHeader'
import { OwnerPrivateEvidenceDrawer } from './OwnerPrivateEvidenceDrawer'
import { groupProfileTopics, ProfileTopicIndex } from './ProfileTopicIndex'

const EMPTY_STRINGS: readonly string[] = []
const EMPTY_GROUPS: readonly ProfileTopicGroup[] = []
const EMPTY_SOURCES: readonly LocalProfileCardSourceAttribution[] = []

function formatProfileTimeZone(timeZone: string, locale: string): string {
  try {
    const formatter = uiDateTimeFormat({ timeZone, timeZoneName: 'longGeneric' }, locale)
    return formatter.formatToParts().find((part) => part.type === 'timeZoneName')?.value ?? timeZone
  } catch {
    // Profiles can carry a time zone that this runtime does not recognize.
    return timeZone
  }
}

export type EditorialProfileDossierProps = {
  displayName: string
  publicHandle?: string | null
  avatar?: AvatarDescriptor
  avatarFallbackSeed?: string | null
  headline?: string | null
  bio?: string | null
  focusAreas?: readonly string[]
  workingStyle?: readonly string[]
  workingOnGroups?: readonly ProfileTopicGroup[]
  sources?: readonly LocalProfileCardSourceAttribution[]
  builtBy?: LocalProfileCardBuiltBy
  agentLabel?: string
  /** Only the local Settings preview may show evidence and earlier topics. */
  showPrivateEvidence?: boolean
  isBuilding?: boolean
  showHeader?: boolean
  compact?: boolean
  headerActions?: React.ReactNode
  location?: string | null
  timeZone?: string | null
  website?: string | null
  onSyncNow?: () => void
  className?: string
}

export function EditorialProfileDossier({
  displayName,
  publicHandle,
  avatar,
  avatarFallbackSeed,
  headline,
  bio,
  focusAreas = EMPTY_STRINGS,
  workingStyle = EMPTY_STRINGS,
  workingOnGroups = EMPTY_GROUPS,
  sources = EMPTY_SOURCES,
  builtBy,
  agentLabel,
  showPrivateEvidence = false,
  isBuilding = false,
  showHeader = true,
  compact = false,
  headerActions,
  location,
  timeZone,
  website,
  onSyncNow,
  className
}: EditorialProfileDossierProps): React.JSX.Element {
  const t = useTranslate()
  const locale = useIntlLocale()

  const cleanHandle = publicHandle?.trim().replace(/^@+/, '') || null
  const cleanHeadline = headline?.trim() || null
  const cleanBio = bio?.trim() || null
  const topics = useMemo(
    () => groupProfileTopics(workingOnGroups, focusAreas),
    [workingOnGroups, focusAreas]
  )
  const hasAnyTopics =
    topics.work.length + topics.interests.length + topics.help.length + topics.requests.length > 0
  const groupsWithNotes = useMemo(
    () =>
      showPrivateEvidence
        ? workingOnGroups.filter((group) => group.notes.length > 0)
        : EMPTY_GROUPS,
    [showPrivateEvidence, workingOnGroups]
  )

  const hasFooterMeta = Boolean(location || timeZone || website)

  const ownerSyncBadge =
    showPrivateEvidence && builtBy === 'agent'
      ? agentLabel
        ? t('settings.profileCard.builtWithProviderBadge', 'Built with {{provider}}', {
            provider: agentLabel
          })
        : t('settings.profileCard.builtWithAgentBadge', 'Built with agent')
      : null

  return (
    <div
      data-editorial-profile-dossier=""
      data-profile-visibility={showPrivateEvidence ? 'owner-private' : 'public'}
      data-compact={compact || undefined}
      className={cn('profile-dossier', className)}
    >
      {showPrivateEvidence ? (
        <div className="flex flex-wrap items-center justify-between gap-2 text-2xs text-muted-foreground">
          <span className="inline-flex items-center gap-1.5">
            <Lock className="size-3 shrink-0" aria-hidden="true" />
            <span>
              {t(
                'settings.profileCard.publicTagsOnlyNotice',
                'Only your topic tags are visible to others. Source notes stay private on this device.'
              )}
            </span>
          </span>
          {ownerSyncBadge ? (
            <span data-profile-built-by-badge="" className="text-2xs">
              {ownerSyncBadge}
            </span>
          ) : null}
        </div>
      ) : null}

      {showHeader ? (
        <EditorialProfileHeader
          displayName={displayName}
          cleanHandle={cleanHandle}
          avatar={avatar}
          avatarFallbackSeed={avatarFallbackSeed}
          cleanHeadline={cleanHeadline}
          bio={compact ? cleanBio : null}
          isBuilding={isBuilding}
          compact={compact}
          headerActions={headerActions}
        />
      ) : null}

      {!showHeader && cleanHeadline ? (
        <p className="font-medium text-foreground">{cleanHeadline}</p>
      ) : null}
      {cleanBio && !(compact && showHeader) ? (
        <section
          className="profile-bio whitespace-pre-wrap"
          aria-label={t('settings.profileCard.aboutHeading', 'About')}
        >
          <p>{cleanBio}</p>
        </section>
      ) : null}
      <ProfileTopicIndex
        topics={topics}
        workingStyle={workingStyle}
        showPrivateEvidence={showPrivateEvidence}
      />

      {showPrivateEvidence ? (
        <OwnerPrivateEvidenceDrawer groupsWithNotes={groupsWithNotes} sources={sources} />
      ) : null}

      {!hasAnyTopics && onSyncNow && !isBuilding ? (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-settings-divider pt-2.5 text-xs text-muted-foreground">
          <span>
            {t(
              'settings.profileCard.emptyTopicsHint',
              'Sync your local agent files to generate your profile topics.'
            )}
          </span>
          <Button type="button" variant="outline" size="xs" onClick={onSyncNow}>
            <RefreshCw className="size-3" />
            {t('settings.profileCard.syncShortButton', 'Sync')}
          </Button>
        </div>
      ) : null}

      {hasFooterMeta ? (
        <div className="profile-metadata">
          {location ? (
            <span className="inline-flex min-w-0 items-center gap-1.5">
              <MapPin className="size-3.5 shrink-0" aria-hidden="true" />
              <span>{location}</span>
            </span>
          ) : null}
          {timeZone ? (
            <span className="inline-flex min-w-0 items-center gap-1.5">
              <Clock className="size-3.5 shrink-0" aria-hidden="true" />
              <span title={timeZone}>{formatProfileTimeZone(timeZone, locale)}</span>
            </span>
          ) : null}
          {website ? (
            <span className="inline-flex min-w-0 items-center gap-1.5">
              <Globe className="size-3.5 shrink-0" aria-hidden="true" />
              <span title={website}>{website.replace(/^https?:\/\//i, '')}</span>
            </span>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
