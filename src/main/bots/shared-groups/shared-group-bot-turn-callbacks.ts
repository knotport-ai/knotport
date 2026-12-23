import type { BotId } from '../../../shared/conversations/chat-view'
import type { RunHeartbeatController } from './shared-group-bot-heartbeat'
import type { SharedGroupBotItemProjector } from './shared-group-bot-item-projector'
import type { BotTurnCallbacks, TurnItemState } from './shared-group-bot-runner-types'

export function createSharedBotTurnCallbacks(
  projector: SharedGroupBotItemProjector | null,
  botId: BotId,
  sessionId: string,
  itemState: TurnItemState,
  heartbeat: RunHeartbeatController | null
): BotTurnCallbacks {
  return {
    onStepEvent: (event) => heartbeat?.pushEvent(event),
    onAlive: () => heartbeat?.noteProgress(),
    onNeedsOwnerApproval: async ({ question, context }) => {
      heartbeat?.pushLabel('Waiting for owner approval')
      const itemUid = await itemState.ensureItemUid()
      if (projector && itemUid) {
        await projector.markNeedsOwner({
          itemUid,
          botId,
          sessionId,
          question,
          context,
          intent: 'decision'
        })
      }
    },
    onWaiting: async ({ waitNote }) => {
      heartbeat?.pushLabel('Checking details')
      const itemUid = await itemState.ensureItemUid()
      if (projector && itemUid) {
        await projector.markWaiting({ itemUid, botId, sessionId, waitNote })
      }
    },
    onResumedWorking: async () => {
      heartbeat?.pushLabel('Working')
      const itemUid = itemState.getItemUid()
      if (projector && itemUid) {
        await projector.markWorking({ itemUid, botId, sessionId })
      }
    }
  }
}
