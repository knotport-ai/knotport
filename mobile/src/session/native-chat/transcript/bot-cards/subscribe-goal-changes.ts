import {
  BOT_GOAL_KINDS,
  botChangeBotIds,
  botChangeConcerns,
  readBotChangeScope
} from '../../../../../../src/shared/bots/bot-change-scope'
import { subscribeSharedClientEvents } from '../../../../transport/connection/shared-client-events'
import type { RpcClient } from '../../../../transport/rpc/rpc-client-contract'

/** Calls `read` once the host can be read, again after each reconnect, and whenever goals change there:
 *  with the bots whose goals did, or null for any of them. */
export function subscribeGoalChanges(
  client: RpcClient,
  read: (botIds: readonly string[] | null) => void
): () => void {
  return subscribeSharedClientEvents(client, (event) => {
    if (event.type === 'ready') {
      read(null)
    } else if (event.type === 'botsChanged') {
      const scope = readBotChangeScope(event)
      if (botChangeConcerns(scope, { kinds: BOT_GOAL_KINDS })) {
        read(botChangeBotIds(scope, BOT_GOAL_KINDS))
      }
    }
  })
}
