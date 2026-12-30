// The panel's Up next: Start leads to the item it began, here or in the page of the bot that has it.
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import type { RpcClient } from '../transport/rpc/rpc-client-contract'
import { useBotUpNext } from './use-bot-up-next'
import type { RouteBot } from './use-route-bot'

export function useBotPanelUpNext(
  props: {
    client: RpcClient | null
    routeBot: RouteBot
    shown: boolean
    online: boolean
    onStartSuggestion: ((ask: string, botId?: string) => void) | null
    /** Opens an item of another bot on this computer; false when that bot is not listed. */
    onOpenBotItem: (botId: string, itemUid: string) => boolean
  },
  pager: { open: (page: `item:${string}`) => void },
  showToast: (message: string, durationMs?: number) => void
): ReturnType<typeof useBotUpNext> {
  const t = useMobileTranslation()
  const { bot, activity, refresh } = props.routeBot
  return useBotUpNext({
    client: props.client,
    botId: bot.id,
    upNext: activity?.upNext,
    showing: props.shown,
    showToast,
    onStart: props.onStartSuggestion,
    onStarted: ({ botId, itemUid, covered }) => {
      const own = botId === bot.id && itemUid !== null
      if (own) {
        pager.open(`item:${itemUid}`)
      }
      // Another bot's item opens over this page, in that bot's own.
      const shown = own || (itemUid !== null && props.onOpenBotItem(botId, itemUid))
      if (covered) {
        showToast(t('chat.botCards.goals.alreadyOpen', 'Already open'))
      } else if (!shown) {
        showToast(t('chat.botCards.goals.started', 'Started'))
      }
    },
    refresh,
    online: props.online
  })
}
