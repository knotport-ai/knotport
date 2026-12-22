// Bot settings: whether the owner's other bots may ask this one privately while they discuss something
// with another person's bot.
import { MessagesSquare } from 'lucide-react'
import { Switch } from '@/components/ui/switch'
import { useTranslate } from '@/i18n/use-translate'
import type { Bot } from '../../../../../shared/bot-types'
import { agentChatPermissionModes } from '../../../../../shared/agent-launch/permissions/agent-chat-permission-support'
import type { BotUpdateParams } from '../../../../../shared/rpc-contract/bots-params'
import { SettingsInsetRow } from './BotSettingsRows'

export function BotDiscussionConsultRow({
  bot,
  update
}: {
  bot: Bot
  update: (updates: BotUpdateParams['updates']) => Promise<Bot | null>
}): React.JSX.Element | null {
  const t = useTranslate()
  // Only a bot whose agent can be held to asking first is ever consulted.
  if (!agentChatPermissionModes(bot.agent)?.modes.includes('ask')) {
    return null
  }
  const title = t(
    'bots.settingsView.discussionConsult.title',
    'Let my other bots consult this bot during discussions'
  )
  return (
    <SettingsInsetRow
      icon={<MessagesSquare />}
      title={title}
      detail={t(
        'bots.settingsView.discussionConsult.detail',
        "Read-only and private. You approve what they share with another person's bot."
      )}
      wrapDetail
      end={
        <Switch
          size="compact"
          className="after:absolute after:-inset-2"
          checked={bot.allowDiscussionConsult === true}
          aria-label={title}
          onCheckedChange={(on) => void update({ allowDiscussionConsult: on })}
        />
      }
    />
  )
}
