// The desktop's Dream on the phone: Tidy-up's switch, How often, Run now, and the last
// run's changes with Undo, which reverts the whole run (its one History row).
import type { ReactNode } from 'react'
import {
  botTidyUp,
  TIDY_UP_EVERY_CHOICES,
  type BotTidyUp,
  type BotTidyUpView,
  type TidyUpEvery
} from '../../../src/shared/bot-memory/views'
import { ListRow } from '../components/list/ListGroup'
import { SheetHeader } from '../components/nav-bar/SheetHeader'
import {
  ChoiceRows,
  DrillRow,
  SwitchRow
} from '../host-screen/workspace-options/workspace-option-rows'
import { intlLocaleFor } from '../i18n/ui-intl-locale'
import { useMobileTranslation, useMobileUiLocale } from '../i18n/use-mobile-translation'
import { useBackClaim } from '../navigation/use-back-claim'
import { lookedWhen } from './bot-up-next-copy'
import type { SheetBot } from './bot-sheet-operations'
import { SettingsNote, SettingsSection } from '../settings/settings-screen-frame'

export type TidyUpPage = 'every' | 'summary'
type Run = NonNullable<BotTidyUpView['last']>

function everyLabel(t: ReturnType<typeof useMobileTranslation>, every: TidyUpEvery): string {
  return every === 'night'
    ? t('bots.tidyUp.everyNight', 'Each night')
    : t('bots.tidyUp.everyWeek', 'Once a week')
}

export function MobileTidyUpSection(props: {
  bot: SheetBot
  view: BotTidyUpView | null
  disabled: boolean
  save: (change: Partial<BotTidyUp>) => void
  onOpen: (page: TidyUpPage) => void
  onTidyNow: () => void
}) {
  const t = useMobileTranslation()
  const intlLocale = intlLocaleFor(useMobileUiLocale())
  const setting = botTidyUp(props.bot)
  const last = props.view?.last ?? null
  return (
    <SettingsSection
      first
      footer={t('bots.tidyUp.footerShort', 'Learns lessons from recent work and organizes memory.')}
    >
      <SwitchRow
        label={t('bots.tidyUp.on', 'Run Dream overnight')}
        detail={
          props.view?.turnedOff
            ? t('bots.tidyUp.turnedOff', 'Dream was paused after repeated failures.')
            : undefined
        }
        value={setting.on}
        disabled={props.disabled}
        onChange={(on) => props.save({ on })}
      />
      {setting.on
        ? [
            <DrillRow
              key="every"
              label={t('bots.tidyUp.every', 'How often')}
              value={everyLabel(t, setting.every)}
              disabled={props.disabled}
              onPress={() => props.onOpen('every')}
            />,
            <ListRow
              key="last"
              title={t('bots.tidyUp.lastTidied', 'Last run')}
              value={last ? lookedWhen(last.at, t, intlLocale) : t('bots.tidyUp.never', 'Not yet')}
              navigates={last !== null}
              onPress={last ? () => props.onOpen('summary') : undefined}
            />,
            <ListRow
              key="now"
              title={
                props.view?.running
                  ? t('bots.tidyUp.tidying', 'Dreaming…')
                  : t('bots.tidyUp.now', 'Run now')
              }
              accent
              disabled={props.disabled || props.view?.running === true || props.bot.paused}
              onPress={props.onTidyNow}
              accessibilityRole="button"
            />
          ]
        : null}
    </SettingsSection>
  )
}

function SummaryGroup(props: { title: string; lines: string[] }) {
  if (props.lines.length === 0) {
    return null
  }
  return (
    <SettingsSection title={props.title}>
      {props.lines.map((line) => (
        <ListRow key={line} title={line} wrapTitle />
      ))}
    </SettingsSection>
  )
}

function Summary(props: { run: Run; busy: boolean; onUndo: (rowId: string) => void }) {
  const t = useMobileTranslation()
  const intlLocale = intlLocaleFor(useMobileUiLocale())
  const { run } = props
  const minutes = Math.max(1, Math.round(run.tookMs / 60_000))
  const tidied = [
    ...(run.merged > 0
      ? [
          t('bots.tidyUp.merged', 'Merged {{count}} repeated lines', {
            count: run.merged,
            defaultValue_one: 'Merged {{count}} repeated line'
          })
        ]
      : []),
    ...run.replaced.map((fact) => t('bots.tidyUp.replaced', 'Marked replaced: {{fact}}', { fact })),
    ...run.filed.map(({ topic, count }) =>
      t('bots.tidyUp.filed', 'Filed {{count}} lines into memory/{{topic}}.md', {
        count,
        topic,
        defaultValue_one: 'Filed {{count}} line into memory/{{topic}}.md'
      })
    ),
    ...(run.moved > 0
      ? [
          t('bots.tidyUp.moved', 'Moved {{count}} old lines to the archive', {
            count: run.moved,
            defaultValue_one: 'Moved {{count}} old line to the archive'
          })
        ]
      : [])
  ]
  return (
    <>
      <SettingsNote>
        {[
          lookedWhen(run.at, t, intlLocale),
          t('bots.tidyUp.readChats', 'read {{count}} chats', {
            count: run.chats,
            defaultValue_one: 'read {{count}} chat'
          }),
          t('bots.tidyUp.took', 'took {{value}} min', { value: minutes })
        ].join(' · ')}
      </SettingsNote>
      <SummaryGroup title={t('bots.tidyUp.learned', 'Lessons learned')} lines={run.learned} />
      <SummaryGroup title={t('bots.tidyUp.tidied', 'Memory changes')} lines={tidied} />
      <SettingsSection
        footer={t('bots.tidyUp.undoNoteShort', 'Reverts this Dream run’s changes to memory.')}
      >
        <ListRow
          title={
            run.undone ? t('bots.tidyUp.undone', 'Undone') : t('bots.tidyUp.undoAll', 'Undo Dream')
          }
          accent={!run.undone}
          disabled={!run.undone && (run.rowId === null || props.busy)}
          onPress={run.undone ? undefined : () => run.rowId && props.onUndo(run.rowId)}
          accessibilityRole="button"
        />
      </SettingsSection>
    </>
  )
}

/** How often, or the last run's changes, drilled into from Dream. */
export function MobileTidyUpPage(props: {
  page: TidyUpPage
  bot: SheetBot
  view: BotTidyUpView | null
  busy: boolean
  save: (change: Partial<BotTidyUp>) => void
  onUndo: (rowId: string) => void
  onBack: () => void
  /** Offline: How often and Undo are off. */
  disabled: boolean
  banner: ReactNode
}) {
  const t = useMobileTranslation()
  useBackClaim(() => {
    props.onBack()
    return true
  })
  const run = props.view?.last ?? null
  return (
    <>
      <SheetHeader
        title={
          props.page === 'every'
            ? t('bots.tidyUp.every', 'How often')
            : t('bots.tidyUp.summaryTitle', 'Latest Dream')
        }
        onBack={{
          label: t('bots.tidyUp.backToTidyUp', 'Back to Dream'),
          onPress: props.onBack
        }}
      />
      {props.banner}
      {props.page === 'every' ? (
        <ChoiceRows
          choices={TIDY_UP_EVERY_CHOICES.map((id) => ({ id, label: everyLabel(t, id) }))}
          selected={botTidyUp(props.bot).every}
          disabled={props.disabled}
          onSelect={(every) => {
            props.save({ every })
            props.onBack()
          }}
        />
      ) : run ? (
        <Summary run={run} busy={props.busy || props.disabled} onUndo={props.onUndo} />
      ) : null}
    </>
  )
}
