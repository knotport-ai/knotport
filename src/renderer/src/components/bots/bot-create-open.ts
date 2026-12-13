import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import { openBotHomeTab } from '@/lib/bot-catalog'
import { useAppStore } from '@/store'
import { BOTS_GROUP_KEY } from '../../../../shared/sidebar-list/sections/group-keys'
import type { Bot } from '../../../../shared/bot-types'

/** Opens a bot just created and shows its row; false, with a toast, when its page could not open yet. */
export async function openCreatedBot(
  bot: Bot,
  reveal = () => openBotHomeTab(bot)
): Promise<boolean> {
  const opened = await reveal().catch(() => false)
  if (opened) {
    // The new bot's row must be visible, from any entry point.
    unfoldSidebarSection(BOTS_GROUP_KEY)
  } else {
    toast.error(
      translate('bots.new.openFailed', '{{name}} was created but could not open yet.', {
        name: bot.name
      })
    )
  }
  return opened
}

/** Unfolds a sidebar section, such as Groups for a group just made, so its new row shows. */
export function unfoldSidebarSection(key: string): void {
  const { collapsedGroups, toggleCollapsedGroup } = useAppStore.getState()
  if (collapsedGroups.has(key)) {
    toggleCollapsedGroup(key)
  }
}
