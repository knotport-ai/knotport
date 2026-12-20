// A tidy-up summary as the review lists it: one row per change, by kind, each with its tag.
import type { Translate } from '@/i18n/use-translate'
import type { BotTidyUpSummary } from '../../../../shared/bot-memory/views'

export type TidyUpChangeKind = 'added' | 'replaced' | 'filed' | 'archived' | 'merged'

export type TidyUpChangeRow = {
  kind: TidyUpChangeKind
  tag: string
  text: string
  /** Shown under the text once the row is open. */
  note?: string
  /** A fact the row may cut short, so it opens to the whole line. */
  expandable: boolean
}

function tag(kind: TidyUpChangeKind, t: Translate): string {
  switch (kind) {
    case 'added':
      return t('settings.bots.tidyUp.tagAdded', 'Learned')
    case 'replaced':
      return t('settings.bots.tidyUp.tagReplaced', 'Replaced')
    case 'filed':
      return t('settings.bots.tidyUp.tagFiled', 'Filed')
    case 'archived':
      return t('settings.bots.tidyUp.tagArchived', 'Archived')
    case 'merged':
      return t('settings.bots.tidyUp.tagMerged', 'Merged')
  }
}

export function tidyUpChangeRows(run: BotTidyUpSummary, t: Translate): TidyUpChangeRow[] {
  const replacedNote = t(
    'settings.bots.tidyUp.replacedNote',
    'A newer line replaced it. It stays in memory/archive.md, marked replaced.'
  )
  return [
    ...run.learned.map((text) => ({
      kind: 'added' as const,
      tag: tag('added', t),
      text,
      expandable: true
    })),
    ...run.replaced.map((text) => ({
      kind: 'replaced' as const,
      tag: tag('replaced', t),
      text,
      note: replacedNote,
      expandable: true
    })),
    ...run.filed.map(({ topic, count }) => ({
      kind: 'filed' as const,
      tag: tag('filed', t),
      text: t('settings.bots.tidyUp.filedRow', '{{count}} lines into memory/{{topic}}.md', {
        count,
        topic,
        defaultValue_one: '{{count}} line into memory/{{topic}}.md'
      }),
      expandable: false
    })),
    ...(run.moved > 0
      ? [
          {
            kind: 'archived' as const,
            tag: tag('archived', t),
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
      : []),
    ...(run.merged > 0
      ? [
          {
            kind: 'merged' as const,
            tag: tag('merged', t),
            text: t('settings.bots.tidyUp.mergedRow', '{{count}} repeated lines merged', {
              count: run.merged,
              defaultValue_one: '{{count}} repeated line merged'
            }),
            expandable: false
          }
        ]
      : [])
  ]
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
