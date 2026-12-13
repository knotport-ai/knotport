import { useTranslate } from '@/i18n/use-translate'
import type { Bot } from '../../../../shared/bot-types'
import { isChiefOfStaffBot } from '../../../../shared/bots/chief-of-staff-policy'
import { CHIEF_OF_STAFF_SIDEBAR_DESCRIPTION } from '../../../../shared/bots/chief-of-staff-template'
import { useBotHome } from '../settings/bots/use-bot-home-file'
import {
  NATIVE_CHAT_EMPTY_AVATAR_CLASS_NAME,
  type NativeChatPersona
} from '../native-chat/host-access/NativeChatEmptyState'
import { useBotForWorkspace } from './bot-workspace'
import { BotAvatar } from './BotAvatar'
import { useBotSoulDescription } from './bot-soul-description'

/** The first paragraph of the bot's SOUL.md; null until it has one of its own. */
export function useBotDescription(bot: Bot | null): string | null {
  return useBotSoulDescription(useBotHome(bot))
}

/** A chat in a bot's home greets as the bot: its picture, its name and its SOUL.md description. */
export function useBotChatPersona(workspaceId: string | null): NativeChatPersona | null {
  const t = useTranslate()
  const bot = useBotForWorkspace(workspaceId)
  const description = useBotDescription(bot)
  if (!bot) {
    return null
  }
  const icon = <BotAvatar bot={bot} className={NATIVE_CHAT_EMPTY_AVATAR_CLASS_NAME} />
  if (isChiefOfStaffBot(bot)) {
    const defaultSidebarDesc = t(
      'bots.chiefOfStaff.sidebarDescription',
      CHIEF_OF_STAFF_SIDEBAR_DESCRIPTION
    )
    const customDescription = description && description !== defaultSidebarDesc ? description : null
    return {
      icon,
      name: bot.name,
      title: bot.name,
      badge: t('bots.chiefOfStaff.emptyBadge', 'Personal Chief of Staff'),
      subtitle:
        customDescription ??
        t(
          'bots.chiefOfStaff.emptySubtitle',
          'Oversees all your bots, open items, sessions, and connected tools — surfaces what needs your decision and delegates execution to specialist bots.'
        )
    }
  }
  return {
    icon,
    name: bot.name,
    subtitle:
      description ??
      t(
        'bots.chat.emptySubtitle',
        'Ask {{name}} anything. It remembers what matters across chats.',
        { name: bot.name }
      )
  }
}
