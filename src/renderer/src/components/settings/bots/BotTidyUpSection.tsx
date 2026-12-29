import { botCodedText } from '../../../../../shared/bots/bot-failure-copy'
import { useState } from 'react'
import { BotTidyUpReview, tidyUpRunMeta } from '@/components/bots/BotTidyUpReview'
import { useBotTidyUp } from '@/components/bots/use-bot-tidy-up'
import { Button } from '@/components/ui/button'
import { Popover, PopoverTrigger } from '@/components/ui/popover'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { translate } from '@/i18n/i18n'
import { useTranslate } from '@/i18n/use-translate'
import { tidyUpSupported, type Bot } from '../../../../../shared/bot-types'
import {
  botTidyUp,
  TIDY_UP_EVERY_CHOICES,
  tidyUpChangeCount,
  type BotTidyUp,
  type TidyUpEvery
} from '../../../../../shared/bot-memory/views'
import type { BotUpdateParams } from '../../../../../shared/rpc-contract/bots-params'
import { Switch } from '@/components/ui/switch'
import { tidyUpLine } from '@/components/bots/bot-settings-row-states'
import { SettingsRow, SettingsSubsectionHeader } from '../form-controls/SettingsFormControls'

function isEvery(value: string): value is TidyUpEvery {
  return TIDY_UP_EVERY_CHOICES.some((choice) => choice === value)
}

const everyLabel = (every: TidyUpEvery): string =>
  every === 'night'
    ? translate('settings.bots.tidyUp.everyNight', 'Each night after 3 AM')
    : translate('settings.bots.tidyUp.everyWeek', 'Once a week, after 3 AM')

/** Settings › Bots › Dream: the nightly Tidy-up, its last run, and Run now. */
export function BotTidyUpSection({
  bot,
  update
}: {
  bot: Bot
  update: (updates: BotUpdateParams['updates']) => Promise<Bot | null>
}): React.JSX.Element | null {
  const t = useTranslate()
  const setting = botTidyUp(bot)
  const { view, tidyNow, undo } = useBotTidyUp(bot)
  const [reviewing, setReviewing] = useState(false)
  // Only the changed field, so quick edits never undo each other.
  const change = (next: Partial<BotTidyUp>): void => {
    void update({ tidyUp: next })
  }
  if (!tidyUpSupported(bot.agent)) {
    return null
  }
  const last = view?.last ?? null
  return (
    <section className="space-y-4">
      <SettingsSubsectionHeader
        description={tidyUpLine(setting, last?.at)}
        action={
          <Switch
            checked={setting.on}
            onCheckedChange={() => change({ on: !setting.on })}
            aria-label={t('settings.bots.tidyUp.title', 'Dream')}
          />
        }
      />
      {view?.turnedOff || !setting.on ? (
        <p className="text-xs text-muted-foreground">
          {view?.turnedOff
            ? t(
                'settings.bots.tidyUp.turnedOff',
                'Dream was paused after repeated failures. Last: {{error}}',
                { error: botCodedText(view.turnedOff, view.turnedOffFailure, t) }
              )
            : t(
                'settings.bots.tidyUp.onDescription',
                'Learns lessons from recent work and organizes memory.'
              )}
        </p>
      ) : null}
      {setting.on ? (
        <>
          <SettingsRow
            label={t('settings.bots.tidyUp.every', 'How often')}
            description={t(
              'settings.bots.tidyUp.everyDescriptionAwake',
              'Runs when this computer is awake and has resources available.'
            )}
            control={
              <Select
                value={setting.every}
                onValueChange={(value) => {
                  if (isEvery(value)) {
                    change({ every: value })
                  }
                }}
              >
                <SelectTrigger
                  size="sm"
                  className="w-64 max-w-full"
                  aria-label={t('settings.bots.tidyUp.every', 'How often')}
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {TIDY_UP_EVERY_CHOICES.map((choice) => (
                    <SelectItem key={choice} value={choice}>
                      {everyLabel(choice)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            }
          />
          <SettingsRow
            label={t('settings.bots.tidyUp.lastTidied', 'Last run')}
            description={
              <>
                {last ? (
                  <>
                    {tidyUpRunMeta(last, false)}
                    {' · '}
                    {t('settings.bots.tidyUp.changes', '{{count}} changes', {
                      count: tidyUpChangeCount(last),
                      defaultValue_one: '{{count}} change'
                    })}
                    {' · '}
                    <Popover open={reviewing} onOpenChange={setReviewing}>
                      <PopoverTrigger asChild>
                        <button
                          type="button"
                          className="underline underline-offset-2 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring data-[state=open]:text-foreground"
                        >
                          {t('settings.bots.tidyUp.review', 'Review')}
                        </button>
                      </PopoverTrigger>
                      <BotTidyUpReview
                        run={last}
                        side="bottom"
                        onUndo={() => last.rowId && void undo(last.rowId)}
                      />
                    </Popover>
                  </>
                ) : (
                  t('settings.bots.tidyUp.never', 'Dream has not run yet.')
                )}
                <br />
                {/* An error takes the standing note's line, so the row keeps its height. */}
                {view?.error && !view.turnedOff
                  ? botCodedText(view.error, view.failure, t)
                  : t(
                      'settings.bots.tidyUp.whileRunning',
                      'Knotport must be running on this computer.'
                    )}
              </>
            }
            control={
              <Button
                variant="outline"
                size="sm"
                busy={view?.running === true}
                busyLabel={t('settings.bots.tidyUp.tidying', 'Dreaming…')}
                disabled={bot.paused}
                onClick={() => void tidyNow()}
              >
                {t('settings.bots.tidyUp.now', 'Run now')}
              </Button>
            }
          />
        </>
      ) : null}
    </section>
  )
}
