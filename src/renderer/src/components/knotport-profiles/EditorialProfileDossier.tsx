import { useMemo } from 'react'
import { Clock, Globe, Lock, MapPin, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { AvatarDescriptor } from '../../../../shared/conversations/people'
import {
  slugifyTopicId,
  topicColorTokenForIndex,
  type LocalProfileCardBuiltBy,
  type LocalProfileCardSourceAttribution,
  type ProfileTopicColorToken,
  type ProfileTopicGroup
} from '../../../../shared/knotport-profiles/local-profile-card'
import { EditorialProfileHeader } from './EditorialProfileHeader'
import { OwnerPrivateEvidenceDrawer } from './OwnerPrivateEvidenceDrawer'
import { ProfileTopicPill } from './ProfileTopicPill'

const EMPTY_STRINGS: readonly string[] = []
const EMPTY_GROUPS: readonly ProfileTopicGroup[] = []
const EMPTY_SOURCES: readonly LocalProfileCardSourceAttribution[] = []

type TopicPillItem = {
  id: string
  label: string
  colorToken: ProfileTopicColorToken
}

function PillSection({
  title,
  items,
  dimmed = false,
  dataSection
}: {
  title: string
  items: readonly TopicPillItem[]
  dimmed?: boolean
  dataSection?: string
}): React.JSX.Element | null {
  if (items.length === 0) {
    return null
  }
  return (
    <section aria-label={title} data-profile-topic-section={dataSection} className="space-y-2">
      <h3 className="text-xs font-semibold text-muted-foreground">{title}</h3>
      <div className={cn('flex flex-wrap gap-1.5', dimmed && 'opacity-80')}>
        {items.map((item) => (
          <ProfileTopicPill
            key={item.id}
            label={item.label}
            colorToken={item.colorToken}
            dataTopicId={item.id}
          />
        ))}
      </div>
    </section>
  )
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
  /**
   * Public views (`false`, default) render ONLY identity + high-level topic pills — zero raw
   * evidence notes and zero `.md` source filenames. Set `true` ONLY inside owner-private Settings.
   */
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

  const cleanHandle = publicHandle?.trim().replace(/^@+/, '') || null
  const cleanHeadline = headline?.trim() || null
  const cleanBio = bio?.trim() || null
  const cleanStyle = useMemo(
    () => workingStyle.filter((note) => note.trim().length > 0),
    [workingStyle]
  )

  const workingOnOnlyGroups = useMemo(
    () => workingOnGroups.filter((group) => group.category === 'working_on'),
    [workingOnGroups]
  )
  const interestOnlyGroups = useMemo(
    () => workingOnGroups.filter((group) => group.category === 'interests'),
    [workingOnGroups]
  )
  const canHelpGroups = useMemo(
    () => workingOnGroups.filter((group) => group.category === 'can_help'),
    [workingOnGroups]
  )
  const lookingForGroups = useMemo(
    () => workingOnGroups.filter((group) => group.category === 'looking_for'),
    [workingOnGroups]
  )
  const earlierGroups = useMemo(
    () => workingOnGroups.filter((group) => group.category === 'earlier'),
    [workingOnGroups]
  )

  const { primaryTopics, interestTopics } = useMemo(() => {
    const seenLabels = new Set<string>()
    const usedIds = new Set<string>()
    const toItems = (groups: readonly ProfileTopicGroup[]): TopicPillItem[] => {
      const items: TopicPillItem[] = []
      for (const group of groups) {
        const key = group.label.toLowerCase()
        if (seenLabels.has(key)) {
          continue
        }
        seenLabels.add(key)
        usedIds.add(group.id)
        items.push({ id: group.id, label: group.label, colorToken: group.colorToken })
      }
      return items
    }
    const primary = toItems(workingOnOnlyGroups)
    const interests = toItems(interestOnlyGroups)
    for (const group of [...canHelpGroups, ...lookingForGroups, ...earlierGroups]) {
      seenLabels.add(group.label.toLowerCase())
      usedIds.add(group.id)
    }

    const extraFocusItems: TopicPillItem[] = []
    for (const topic of focusAreas) {
      const trimmed = topic.trim()
      const key = trimmed.toLowerCase()
      if (!trimmed || seenLabels.has(key)) {
        continue
      }
      seenLabels.add(key)
      const baseId = slugifyTopicId(trimmed)
      let uniqueId = baseId
      let suffix = 2
      while (usedIds.has(uniqueId)) {
        uniqueId = `${baseId}-${suffix++}`
      }
      usedIds.add(uniqueId)
      extraFocusItems.push({
        id: uniqueId,
        label: trimmed,
        colorToken: topicColorTokenForIndex(
          primary.length + interests.length + extraFocusItems.length
        )
      })
    }

    if (primary.length === 0 && extraFocusItems.length > 0) {
      return { primaryTopics: extraFocusItems, interestTopics: interests }
    }
    return { primaryTopics: primary, interestTopics: [...interests, ...extraFocusItems] }
  }, [
    canHelpGroups,
    earlierGroups,
    focusAreas,
    interestOnlyGroups,
    lookingForGroups,
    workingOnOnlyGroups
  ])

  const groupsWithNotes = useMemo(
    () =>
      showPrivateEvidence
        ? workingOnGroups.filter((group) => group.notes.length > 0)
        : EMPTY_GROUPS,
    [showPrivateEvidence, workingOnGroups]
  )

  const hasAnyTopics = Boolean(
    primaryTopics.length > 0 ||
    interestTopics.length > 0 ||
    canHelpGroups.length > 0 ||
    lookingForGroups.length > 0
  )
  const hasFooterMeta = Boolean(location || timeZone || website)

  const primaryHeading =
    workingOnOnlyGroups.length > 0
      ? t('settings.profileCard.workingOnHeading', 'Working on')
      : t('settings.profileCard.nowHeading', 'Now')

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
      className={cn('text-foreground', className)}
    >
      {showHeader ? (
        <EditorialProfileHeader
          displayName={displayName}
          cleanHandle={cleanHandle}
          avatar={avatar}
          avatarFallbackSeed={avatarFallbackSeed}
          cleanHeadline={cleanHeadline}
          metadataSubtitle=""
          isBuilding={isBuilding}
          compact={compact}
          headerActions={headerActions}
        />
      ) : null}

      <div className={cn('flex flex-col', compact ? 'gap-3.5' : 'gap-4 px-5 py-4')}>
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
              <span
                data-profile-built-by-badge=""
                className="shrink-0 rounded-md bg-muted/70 px-1.5 py-0.5 text-3xs font-medium text-foreground/80"
              >
                {ownerSyncBadge}
              </span>
            ) : null}
          </div>
        ) : null}

        {!showHeader && cleanHeadline ? (
          <p className="text-xs font-medium text-foreground/85">{cleanHeadline}</p>
        ) : null}

        {cleanBio ? (
          <section className="space-y-1">
            <h3 className="text-xs font-semibold text-muted-foreground">
              {t('settings.profileCard.aboutHeading', 'About')}
            </h3>
            <p className="whitespace-pre-wrap break-words text-[12.5px] leading-[1.5] text-foreground/85">
              {cleanBio}
            </p>
          </section>
        ) : null}

        <PillSection title={primaryHeading} items={primaryTopics} dataSection="working_on" />
        <PillSection
          title={t('settings.profileCard.interestsHeading', 'Interests')}
          items={interestTopics}
          dataSection="interests"
        />
        <PillSection
          title={t('settings.profileCard.canHelpHeading', 'Can help')}
          items={canHelpGroups}
          dataSection="can_help"
        />
        <PillSection
          title={t('settings.profileCard.lookingForHeading', 'Looking for')}
          items={lookingForGroups}
          dataSection="looking_for"
        />
        {showPrivateEvidence ? (
          <PillSection
            title={t('settings.profileCard.earlierHeading', 'Earlier')}
            items={earlierGroups}
            dimmed
            dataSection="earlier"
          />
        ) : null}

        {cleanStyle.length > 0 ? (
          <section className="space-y-1.5">
            <h3 className="text-xs font-semibold text-muted-foreground">
              {t('settings.profileCard.collaborationStyleHeading', 'Collaboration style')}
            </h3>
            <div className="ml-1.5 flex flex-col gap-1 border-l-[1.5px] border-border/60 pl-3">
              {cleanStyle.map((note) => (
                <p
                  key={note}
                  className="break-words text-[12.5px] leading-[1.48] text-foreground/85"
                >
                  {note}
                </p>
              ))}
            </div>
          </section>
        ) : null}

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
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-border/50 pt-3 text-xs text-muted-foreground">
            {location ? (
              <span className="inline-flex min-w-0 items-center gap-1.5">
                <MapPin className="size-3.5 shrink-0" aria-hidden="true" />
                <span className="truncate">{location}</span>
              </span>
            ) : null}
            {timeZone ? (
              <span className="inline-flex min-w-0 items-center gap-1.5">
                <Clock className="size-3.5 shrink-0" aria-hidden="true" />
                <span className="truncate font-mono text-2xs">{timeZone}</span>
              </span>
            ) : null}
            {website ? (
              <span className="inline-flex min-w-0 items-center gap-1.5">
                <Globe className="size-3.5 shrink-0" aria-hidden="true" />
                <span className="truncate">{website}</span>
              </span>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  )
}
