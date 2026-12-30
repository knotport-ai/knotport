// Start on a planned Knotport item, as its status picker does: In progress mails its bot one turn.
import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import type { BotRef } from '@/lib/bot-hosts'
import { botFailureMessage } from '@/components/bots/bot-presentation'
import { setBotItemsStatus } from '@/components/bots/items/bot-item-bulk-writes'

/** Says why it did not start in its host's own words, where it has any: started again after that, it is an
 *  answer to them. */
export async function startBoardItem(bot: BotRef, uid: string): Promise<void> {
  try {
    await setBotItemsStatus(bot, [uid], 'working')
  } catch (error) {
    toast.error(
      botFailureMessage(error) ??
        translate('taskBoard.knotport.startFailed', 'Could not start the item.')
    )
  }
}
