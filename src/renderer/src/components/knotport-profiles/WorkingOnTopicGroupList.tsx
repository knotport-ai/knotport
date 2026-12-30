import { ChevronDown, ChevronUp } from 'lucide-react'
import { uiDateTimeFormat } from '@/i18n/ui-intl-formatters'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import type { ProfileTopicGroup } from '../../../../shared/knotport-profiles/local-profile-card'
import { SmartTruncate } from '@/components/ui/smart-truncate'

const DEFAULT_VISIBLE_NOTES = 3
const NOTE_DATE: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', timeZone: 'UTC' }

function formatShortIsoDate(iso: string, locale: string): string {
  const parts = iso.split('-').map(Number)
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) {
    return iso
  }
  try {
    const date = new Date(Date.UTC(parts[0]!, parts[1]! - 1, parts[2]!))
    return uiDateTimeFormat(NOTE_DATE, locale).format(date)
  } catch {
    return iso
  }
}

function formatTopicDateRange(
  firstSeen: string | undefined,
  lastSeen: string | undefined,
  locale: string
): string | null {
  if (!firstSeen && !lastSeen) {
    return null
  }
  const start = firstSeen ? formatShortIsoDate(firstSeen, locale) : null
  const end = lastSeen ? formatShortIsoDate(lastSeen, locale) : null
  if (start && end && firstSeen !== lastSeen) {
    return `${start} – ${end}`
  }
  return end ?? start
}

export function WorkingOnTopicGroupList({
  groups,
  expandedGroups,
  onToggleExpanded
}: {
  groups: readonly ProfileTopicGroup[]
  expandedGroups: ReadonlySet<string>
  onToggleExpanded: (groupId: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const locale = useIntlLocale()

  return (
    <section aria-label={t('settings.profileCard.workingOnHeading', 'Working on')}>
      <div className="mb-2.5 flex items-center justify-between gap-2">
        <h3 className="text-xs font-semibold text-muted-foreground">
          {t('settings.profileCard.workingOnHeading', 'Working on')}
        </h3>
      </div>
      <div className="divide-y divide-border/50">
        {groups.map((group) => {
          const isExpanded = expandedGroups.has(group.id)
          const hiddenCount = Math.max(0, group.notes.length - DEFAULT_VISIBLE_NOTES)
          const displayedNotes = isExpanded
            ? group.notes
            : group.notes.slice(0, DEFAULT_VISIBLE_NOTES)
          const dateRange = formatTopicDateRange(group.firstSeen, group.lastSeen, locale)

          return (
            <div
              key={group.id}
              data-working-on-group={group.id}
              className="py-3.5 first:pt-0 last:pb-0"
            >
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <h4 className="font-medium text-foreground">{group.label}</h4>
                {dateRange ? (
                  <span className="shrink-0 text-2xs text-muted-foreground/75 tabular-nums whitespace-nowrap">
                    {dateRange}
                  </span>
                ) : null}
              </div>
              <div className="ml-1.5 flex flex-col gap-2 border-l-[1.5px] border-border/60 pl-3">
                {displayedNotes.map((note, noteIndex) => (
                  <div
                    key={`${group.id}-${noteIndex}`}
                    data-working-on-note=""
                    className="flex min-w-0 flex-col gap-0.5 rounded-md px-1.5 py-1 transition-colors hover:bg-muted/50"
                  >
                    <p
                      data-note-text=""
                      className="min-w-0 w-full break-words text-[12.5px] leading-[1.48] text-foreground/85"
                    >
                      {note.text}
                    </p>
                    {note.sourceFile || note.date ? (
                      <div className="flex min-w-0 items-center gap-1.5 text-3xs text-muted-foreground/70">
                        {note.sourceFile ? (
                          <SmartTruncate
                            data-note-source-file=""
                            mode="path"
                            text={note.sourceFile}
                            className="max-w-[220px] font-mono"
                          />
                        ) : null}
                        {note.sourceFile && note.date ? <span aria-hidden="true">·</span> : null}
                        {note.date ? (
                          <span className="shrink-0 tabular-nums">
                            {formatShortIsoDate(note.date, locale)}
                          </span>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                ))}
              </div>
              {hiddenCount > 0 ? (
                <button
                  type="button"
                  data-toggle-more-notes={group.id}
                  aria-expanded={isExpanded}
                  onClick={() => onToggleExpanded(group.id)}
                  className="mt-1.5 ml-4 inline-flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 text-2xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {isExpanded ? (
                    <>
                      <ChevronUp className="size-3" aria-hidden="true" />
                      <span>{t('settings.profileCard.showFewerNotes', 'Show fewer notes')}</span>
                    </>
                  ) : (
                    <>
                      <ChevronDown className="size-3" aria-hidden="true" />
                      <span>
                        {hiddenCount === 1
                          ? t('settings.profileCard.showOneMoreNote', 'Show 1 more note')
                          : t('settings.profileCard.showMoreNotes', 'Show {{count}} more notes', {
                              count: hiddenCount
                            })}
                      </span>
                    </>
                  )}
                </button>
              ) : null}
            </div>
          )
        })}
      </div>
    </section>
  )
}
