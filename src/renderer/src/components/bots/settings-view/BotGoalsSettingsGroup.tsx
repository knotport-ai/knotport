// Bot settings: where its owner sees what it proposes, in the Superagent's briefing or in its own chat.
import { BellRing, Goal } from 'lucide-react'
import { Switch } from '@/components/ui/switch'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import type { Bot } from '../../../../../shared/bot-types'
import { botGoalRollup } from '../../../../../shared/bots/bot-goal-rollup'
import { isChiefOfStaffBot } from '../../../../../shared/bots/chief-of-staff-policy'
import type { BotUpdateParams } from '../../../../../shared/rpc-contract/bots-params'
import { useGoalRollupRoute, type GoalRollupRoute } from '../goals/use-goal-rollup-target'
import { SettingsInsetGroup, SettingsInsetRow } from './BotSettingsRows'

function whereTheyGo(rolledUp: boolean, { target, able }: GoalRollupRoute, t: Translate): string {
  if (!rolledUp) {
    return t('bots.settingsView.goalRollup.direct', 'They come in this bot’s own chat.')
  }
  if (target) {
    return t(
      'bots.settingsView.goalRollup.briefed',
      '{{bot}} lists them with every other bot’s, morning and afternoon.',
      { bot: target.name }
    )
  }
  return able > 1
    ? t(
        'bots.settingsView.goalRollup.several',
        'More than one Superagent is on, so they come in this bot’s own chat for now.'
      )
    : t(
        'bots.settingsView.goalRollup.none',
        'No Superagent is on, so they come in this bot’s own chat for now.'
      )
}

/** Nothing for a Superagent, whose own proposals are in its own briefing. */
export function BotGoalsSettingsGroup({
  bot,
  update
}: {
  bot: Bot
  update: (updates: BotUpdateParams['updates']) => Promise<Bot | null>
}): React.JSX.Element | null {
  const t = useTranslate()
  const route = useGoalRollupRoute(bot)
  if (!route || isChiefOfStaffBot(bot)) {
    return null
  }
  const rolledUp = botGoalRollup(bot) === 'superagent'
  const title = t('bots.settingsView.goalRollup.title', 'Proposals in the Superagent’s briefing')
  const urgentTitle = t('bots.settingsView.goalRollup.urgent', 'Urgent ones straight to me')
  return (
    <SettingsInsetGroup title={t('bots.goals.title', 'Goals')}>
      <SettingsInsetRow
        icon={<Goal />}
        title={title}
        detail={whereTheyGo(rolledUp, route, t)}
        wrapDetail
        end={
          <Switch
            size="compact"
            className="after:absolute after:-inset-2"
            checked={rolledUp}
            aria-label={title}
            onCheckedChange={() => void update({ goalRollup: rolledUp ? 'direct' : 'superagent' })}
          />
        }
      />
      {route.target ? (
        <SettingsInsetRow
          icon={<BellRing />}
          title={urgentTitle}
          detail={t(
            'bots.settingsView.goalRollup.urgentDetail',
            'On, an urgent proposal comes in this bot’s own chat instead of the Superagent’s.'
          )}
          wrapDetail
          end={
            <Switch
              size="compact"
              className="after:absolute after:-inset-2"
              checked={bot.goalUrgentDirect === true}
              aria-label={urgentTitle}
              onCheckedChange={() =>
                void update({ goalUrgentDirect: bot.goalUrgentDirect !== true })
              }
            />
          }
        />
      ) : null}
    </SettingsInsetGroup>
  )
}
