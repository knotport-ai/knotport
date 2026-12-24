import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import { openBotHomeTab } from '@/lib/bot-catalog'
import { useAppStore } from '@/store'
import type { Bot } from '../../../../shared/bot-types'

/** Opens a bot just created and shows its row; false, with a toast, when its page could not open yet. */
export async function openCreatedBot(
  bot: Bot,
  reveal = () => openBotHomeTab(bot)
): Promise<boolean> {
  const opened = await reveal().catch(() => false)
  if (opened) {
    // The new bot's page must be the one showing, from any entry point.
    useAppStore.getState().setSidebarPage('bots')
  } else {
    toast.error(
      translate('bots.new.openFailed', '{{name}} was created but could not open yet.', {
        name: bot.name
      })
    )
  }
  return opened
}
