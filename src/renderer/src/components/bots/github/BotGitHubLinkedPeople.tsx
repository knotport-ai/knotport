// @protected-copy: it is part of the GitHub setup dialog, where the owner decides who may ask the bot.
import React from 'react'
import { useTranslate } from '@/i18n/use-translate'
import type { Bot } from '../../../../../shared/bot-types'
import { BotWhoCanAskList } from '../BotWhoCanAskList'
import { useGitHubWhoCanAsk } from './use-github-who-can-ask'

/** Once linked and installed, the owner picks who may ask the bot on GitHub. */
export function LinkedPeople({ bot }: { bot: Bot }): React.JSX.Element {
  const t = useTranslate()
  return (
    <BotWhoCanAskList
      bot={bot}
      service={useGitHubWhoCanAsk(bot.hostId, true)}
      compactCaption={t('bots.github.setup.whoCanAsk', 'Who can ask')}
    />
  )
}
