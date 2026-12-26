// When a bot's look-around may speak up: its digests, its quiet hours, and whether a digest alerts.
// They belong to the bot's default goal; its other goals are set where they are listed.
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { botHostTakes } from '@/components/bots/bot-host-capability'
import { openBotGoals, updateGoal } from '@/components/bots/goals/bot-goal-actions'
import { useBotGoals } from '@/components/bots/goals/use-bot-goals'
import { openBotHomeTab } from '@/lib/bot-catalog'
import { uiDateTimeFormat } from '@/i18n/ui-intl-formatters'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import { BOTS_GOALS_RUNTIME_CAPABILITY } from '../../../../../shared/bot-runtime-capabilities'
import type { Bot } from '../../../../../shared/bot-types'
import {
  GOAL_CADENCE_DEFAULTS,
  GOAL_DIGEST_HOURS,
  GOAL_DIGEST_SLOTS,
  type GoalCadence,
  type GoalDigestSlot
} from '../../../../../shared/bots/bot-goal-cadence'
import { SettingsRow, SettingsSwitchRow } from '../form-controls/SettingsFormControls'

const DIGEST_CHOICES: Record<string, GoalDigestSlot[]> = {
  both: ['morning', 'afternoon'],
  morning: ['morning'],
  afternoon: ['afternoon'],
  off: []
}

const digestChoice = (digest: GoalCadence['digest']): string => {
  const slots = GOAL_DIGEST_SLOTS.filter((slot) => digest.includes(slot))
  return slots.length === 2 ? 'both' : (slots[0] ?? 'off')
}

function digestLabel(slots: readonly GoalDigestSlot[], t: Translate): string {
  if (slots.length === 0) {
    return t('settings.bots.goalCadence.off', 'Off')
  }
  return slots
    .map((slot) =>
      uiDateTimeFormat({ hour: 'numeric', minute: '2-digit' }).format(
        new Date(2000, 0, 1, GOAL_DIGEST_HOURS[slot])
      )
    )
    .join(' · ')
}

export function BotGoalCadenceRows({ bot }: { bot: Bot }): React.JSX.Element | null {
  return botHostTakes(bot, BOTS_GOALS_RUNTIME_CAPABILITY) ? <CadenceRows bot={bot} /> : null
}

function CadenceRows({ bot }: { bot: Bot }): React.JSX.Element | null {
  const t = useTranslate()
  const closeSettings = useAppStore((s) => s.closeSettingsPage)
  const goal = useBotGoals(bot).goals?.goals.find(({ kind }) => kind === 'default')
  if (!goal) {
    return null
  }
  const { cadence } = goal
  const change = (next: Partial<GoalCadence>): void => {
    void updateGoal(bot, goal.id, { cadence: { ...cadence, ...next } })
  }
  const { quiet } = cadence
  const quietTime = (edge: 'from' | 'to', label: string): React.JSX.Element | null =>
    quiet ? (
      <Input
        // A saved time replaces what is typed; a half-typed one is never sent.
        key={quiet[edge]}
        type="time"
        className="h-8 w-28"
        aria-label={label}
        defaultValue={quiet[edge]}
        onBlur={(event) => {
          const { value } = event.target
          if (value && value !== quiet[edge]) {
            change({ quiet: { ...quiet, [edge]: value } })
          }
        }}
      />
    ) : null
  return (
    <>
      <SettingsRow
        label={t('settings.bots.goalCadence.digest', 'Digest')}
        description={t(
          'settings.bots.goalCadence.digestDescription',
          'What it finds waits for these times, unless it is urgent.'
        )}
        control={
          <Select
            value={digestChoice(cadence.digest)}
            onValueChange={(value) => change({ digest: DIGEST_CHOICES[value] ?? cadence.digest })}
          >
            <SelectTrigger
              size="sm"
              className="w-64 max-w-full"
              aria-label={t('settings.bots.goalCadence.digest', 'Digest')}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {Object.entries(DIGEST_CHOICES).map(([choice, slots]) => (
                <SelectItem key={choice} value={choice}>
                  {digestLabel(slots, t)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        }
      />
      <SettingsRow
        label={t('settings.bots.goalCadence.quiet', 'Quiet hours')}
        description={t(
          'settings.bots.goalCadence.quietDescription',
          'Nothing from its goals reaches you between these times.'
        )}
        control={
          <div className="flex flex-wrap items-center justify-end gap-2">
            {quietTime('from', t('settings.bots.goalCadence.quietFrom', 'Quiet from'))}
            {quietTime('to', t('settings.bots.goalCadence.quietTo', 'Quiet until'))}
            <Switch
              checked={quiet !== null}
              onCheckedChange={(on) => change({ quiet: on ? GOAL_CADENCE_DEFAULTS.quiet : null })}
              aria-label={t('settings.bots.goalCadence.quiet', 'Quiet hours')}
            />
          </div>
        }
      />
      <SettingsSwitchRow
        label={t('settings.bots.goalCadence.alert', 'Alert me once per digest')}
        checked={cadence.digestAlert}
        onChange={() => change({ digestAlert: !cadence.digestAlert })}
      />
      <SettingsRow
        label={t('settings.bots.goalCadence.goals', 'Goals')}
        description={t(
          'settings.bots.goalCadence.goalsDescription',
          'What it keeps watching for you, and what it proposes.'
        )}
        control={
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              closeSettings()
              void openBotHomeTab(bot).then((opened) => {
                if (opened) {
                  openBotGoals(bot.id)
                }
              })
            }}
          >
            {t('bots.goals.card.open', 'Open goals')}
          </Button>
        }
      />
    </>
  )
}
