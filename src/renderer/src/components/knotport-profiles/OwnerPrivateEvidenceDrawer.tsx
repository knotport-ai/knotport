import { useMemo, useState } from 'react'
import { ChevronDown, ChevronUp, Lock } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import type {
  LocalProfileCardSourceAttribution,
  ProfileTopicGroup
} from '../../../../shared/knotport-profiles/local-profile-card'
import { ProfileTopicPill } from './ProfileTopicPill'
import { WorkingOnTopicGroupList } from './WorkingOnTopicGroupList'

export function OwnerPrivateEvidenceDrawer({
  groupsWithNotes,
  sources
}: {
  groupsWithNotes: readonly ProfileTopicGroup[]
  sources: readonly LocalProfileCardSourceAttribution[]
}): React.JSX.Element | null {
  const t = useTranslate()
  const [evidenceOpen, setEvidenceOpen] = useState(false)
  const [activeTopicId, setActiveTopicId] = useState<string | null>(null)
  const [expandedGroups, setExpandedGroups] = useState<ReadonlySet<string>>(() => new Set())

  const filterableIds = useMemo(
    () => new Set(groupsWithNotes.map((group) => group.id)),
    [groupsWithNotes]
  )
  const effectiveFilterId = activeTopicId && filterableIds.has(activeTopicId) ? activeTopicId : null
  const visibleGroups = useMemo(
    () =>
      effectiveFilterId
        ? groupsWithNotes.filter((group) => group.id === effectiveFilterId)
        : groupsWithNotes,
    [effectiveFilterId, groupsWithNotes]
  )
  const totalNoteCount = useMemo(
    () => groupsWithNotes.reduce((sum, group) => sum + group.notes.length, 0),
    [groupsWithNotes]
  )

  const summary = useMemo(() => {
    const parts: string[] = []
    if (totalNoteCount > 0) {
      parts.push(
        totalNoteCount === 1
          ? t('settings.profileCard.noteCountOne', '1 note')
          : t('settings.profileCard.noteCountMany', '{{count}} notes', { count: totalNoteCount })
      )
    }
    if (sources.length > 0) {
      parts.push(
        sources.length === 1
          ? t('settings.profileCard.localFileCountOne', '1 local file')
          : t('settings.profileCard.localFileCountMany', '{{count}} local files', {
              count: sources.length
            })
      )
    }
    return parts.join(' · ')
  }, [sources.length, t, totalNoteCount])

  if (groupsWithNotes.length === 0) {
    return null
  }

  const toggleExpanded = (groupId: string): void => {
    setExpandedGroups((prev) => {
      const next = new Set(prev)
      if (next.has(groupId)) {
        next.delete(groupId)
      } else {
        next.add(groupId)
      }
      return next
    })
  }

  return (
    <section
      data-owner-private-evidence=""
      className="border-t border-border/50 pt-3"
      aria-label={t('settings.profileCard.privateEvidenceHeading', 'Private source notes')}
    >
      <button
        type="button"
        data-toggle-private-evidence=""
        aria-expanded={evidenceOpen}
        onClick={() => setEvidenceOpen((prev) => !prev)}
        className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-md py-1 text-left text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
      >
        <span className="inline-flex min-w-0 items-center gap-1.5">
          <Lock className="size-3 shrink-0" aria-hidden="true" />
          <span>{t('settings.profileCard.privateEvidenceHeading', 'Private source notes')}</span>
          {summary ? (
            <span className="truncate text-2xs font-normal text-muted-foreground/75 tabular-nums">
              ({summary})
            </span>
          ) : null}
        </span>
        {evidenceOpen ? (
          <ChevronUp className="size-3.5 shrink-0" aria-hidden="true" />
        ) : (
          <ChevronDown className="size-3.5 shrink-0" aria-hidden="true" />
        )}
      </button>

      {evidenceOpen ? (
        <div className="mt-3 space-y-3">
          {groupsWithNotes.length > 1 ? (
            <div className="flex flex-wrap items-center gap-1.5">
              {groupsWithNotes.map((group) => (
                <ProfileTopicPill
                  key={group.id}
                  label={group.label}
                  colorToken={group.colorToken}
                  interactive
                  active={effectiveFilterId === group.id}
                  dataTopicId={group.id}
                  onClick={() => setActiveTopicId((prev) => (prev === group.id ? null : group.id))}
                />
              ))}
              {effectiveFilterId ? (
                <button
                  type="button"
                  onClick={() => setActiveTopicId(null)}
                  className="cursor-pointer px-1.5 text-2xs font-medium text-muted-foreground transition-colors hover:text-foreground"
                >
                  {t('settings.profileCard.clearTopicFilter', 'Show all topics')}
                </button>
              ) : null}
            </div>
          ) : null}

          <WorkingOnTopicGroupList
            groups={visibleGroups}
            expandedGroups={expandedGroups}
            onToggleExpanded={toggleExpanded}
          />
        </div>
      ) : null}
    </section>
  )
}
