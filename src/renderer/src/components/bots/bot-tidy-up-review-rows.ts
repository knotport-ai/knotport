// Dream changes grouped for review.
import type { Translate } from '@/i18n/use-translate'
import type { BotTidyUpSummary } from '../../../../shared/bot-memory/views'

export type TidyUpChangeRow = {
  text: string
  note?: string
  expandable: boolean
}

type TidyUpChangeGroup = {
  kind: 'added' | 'replaced' | 'filed' | 'archived' | 'merged'
  caption: string
  rows: TidyUpChangeRow[]
}

export function tidyUpChangeGroups(run: BotTidyUpSummary, t: Translate) {
  const replacedNote = t(
    'settings.bots.tidyUp.replacedNote',
    'A newer line replaced it. It stays in memory/archive.md, marked replaced.'
  )
  const groups: TidyUpChangeGroup[] = [
    {
      kind: 'added',
      caption: t('settings.bots.tidyUp.tagAdded', 'Learned'),
      rows: run.learned.map((text) => ({ text, expandable: true }))
    },
    {
      kind: 'replaced',
      caption: t('settings.bots.tidyUp.tagReplaced', 'Replaced'),
      rows: run.replaced.map((text) => ({ text, note: replacedNote, expandable: true }))
    },
    {
      kind: 'filed',
      caption: t('settings.bots.tidyUp.tagFiled', 'Filed'),
      rows: run.filed.map(({ topic, count }) => ({
        text: t('settings.bots.tidyUp.filedRow', '{{count}} lines into memory/{{topic}}.md', {
          count,
          topic,
          defaultValue_one: '{{count}} line into memory/{{topic}}.md'
        }),
        expandable: false
      }))
    },
    {
      kind: 'archived',
      caption: t('settings.bots.tidyUp.tagArchived', 'Archived'),
      rows:
        run.moved > 0
          ? [
              {
                text: t(
                  'settings.bots.tidyUp.archivedRow',
                  '{{count}} old lines to memory/archive.md',
                  {
                    count: run.moved,
                    defaultValue_one: '{{count}} old line to memory/archive.md'
                  }
                ),
                expandable: false
              }
            ]
          : []
    },
    {
      kind: 'merged',
      caption: t('settings.bots.tidyUp.tagMerged', 'Merged'),
      rows:
        run.merged > 0
          ? [
              {
                text: t('settings.bots.tidyUp.mergedRow', '{{count}} repeated lines merged', {
                  count: run.merged,
                  defaultValue_one: '{{count}} repeated line merged'
                }),
                expandable: false
              }
            ]
          : []
    }
  ]
  return groups
    .filter(({ rows }) => rows.length > 0)
    .map(({ kind, caption, rows }) => {
      // A legacy receipt can include the same line twice.
      const occurrences = new Map<string, number>()
      return {
        kind,
        caption,
        rows: rows.map((row) => {
          const occurrence = (occurrences.get(row.text) ?? 0) + 1
          occurrences.set(row.text, occurrence)
          return { ...row, id: `${kind}:${occurrence}:${row.text}` }
        })
      }
    })
}

/** "6 added · 1 replaced · 2 filed · 1 archived", leaving out kinds the run had none of. */
export function tidyUpKindCounts(run: BotTidyUpSummary, t: Translate): string[] {
  const filed = run.filed.reduce((sum, { count }) => sum + count, 0)
  return [
    run.learned.length > 0 &&
      t('settings.bots.tidyUp.countAdded', '{{value}} learned', { value: run.learned.length }),
    run.replaced.length > 0 &&
      t('settings.bots.tidyUp.countReplaced', '{{value}} replaced', {
        value: run.replaced.length
      }),
    filed > 0 && t('settings.bots.tidyUp.countFiled', '{{value}} filed', { value: filed }),
    run.moved > 0 &&
      t('settings.bots.tidyUp.countArchived', '{{value}} archived', { value: run.moved }),
    run.merged > 0 &&
      t('settings.bots.tidyUp.countMerged', '{{value}} merged', { value: run.merged })
  ].filter((part): part is string => typeof part === 'string')
}
