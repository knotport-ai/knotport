import { Network } from 'lucide-react'
import { Switch } from '@/components/ui/switch'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import { BOTS_CODE_WORK_RUNTIME_CAPABILITY } from '../../../../../shared/bot-runtime-capabilities'
import type { Bot } from '../../../../../shared/bot-types'
import { BOT_CODE_WORK_NAME, botCodeWork } from '../../../../../shared/bots/bot-code-work'
import type { BotUpdateParams } from '../../../../../shared/rpc-contract/bots-params'
import { botHostTakes } from '../bot-host-capability'
import { SettingsInsetRow } from './BotSettingsRows'

/** Whether this bot hands longer work to workers. Set back to what its computer does, it follows it again. */
export function BotWorkerAgentsRow({
  bot,
  update
}: {
  bot: Bot
  update: (updates: BotUpdateParams['updates']) => Promise<Bot | null>
}): React.JSX.Element | null {
  const t = useTranslate()
  const localDefault = useAppStore((state) => state.settings?.botCodeWork)
  if (!botHostTakes(bot, BOTS_CODE_WORK_RUNTIME_CAPABILITY)) {
    return null
  }
  const computer = {
    botCodeWork: bot.hostId === 'local' ? localDefault : bot.codeWorkDefault
  }
  const usesWorkers = botCodeWork(bot, computer) === 'workers'
  const title = t('settings.bots.useWorkers', BOT_CODE_WORK_NAME)
  const next = usesWorkers ? 'self' : 'workers'
  return (
    <SettingsInsetRow
      icon={<Network />}
      title={title}
      detail={
        usesWorkers
          ? t(
              'bots.settingsView.useWorkersOn',
              'Longer work goes to a separate agent, so you can keep talking to this bot.'
            )
          : t(
              'bots.settingsView.useWorkersOff',
              'This bot does longer work in its own chat, which stays busy until it is done.'
            )
      }
      wrapDetail
      end={
        <Switch
          size="compact"
          className="after:absolute after:-inset-2"
          checked={usesWorkers}
          aria-label={title}
          onCheckedChange={() =>
            void update({ codeWork: next === botCodeWork(null, computer) ? null : next })
          }
        />
      }
    />
  )
}
