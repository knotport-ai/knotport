// What `presentation` of a `gateway.thread` answer holds: every row of the page in the order it is
// drawn. A phone draws updates and answered asks that follow one another as one fold, "N updates" from
// two on, and any `row` ends it; nothing has to be told from a row's words.
import type { GATEWAY_PRESENTATION_VERSION } from '../../../shared/gateway/gateway-network-v1'
import type { GatewayStatusUpdate } from './gateway-status-group-types'
import type { GatewayThreadMessage } from './gateway-visible-thread'

type Placed = {
  /** The first of `sourceIds`, so a row is known by the same id on every read. */
  id: string
  /** The entries it stands for: ids of `messages` where one tells it, else the chat's own. Each is in
   *  one row only, so pages join by them. */
  sourceIds: string[]
}

export type GatewayPresentedUpdate = GatewayStatusUpdate & {
  /** What happened, for an update none of the actions says in full. */
  event?:
    | 'automation_ran'
    | 'automation_not_started'
    | 'automation_created'
    | 'automation_updated'
    | 'wait_ended'
    | 'tool_added'
    | 'memory_updated'
  /** With the last update of a worker: what came of its work. */
  workerSummary?: string
}

export type GatewayPresentationRow = Placed &
  (
    | {
        type: 'update'
        /** The item it is about; absent when it names none, or several. */
        itemUID?: string
        itemNumber?: number
        itemTitle?: string
        itemStatus?: string
        update: GatewayPresentedUpdate
      }
    | {
        /** Asks the owner answered in full, which their items prove. */
        type: 'answered'
        at: number
        asks: {
          ownerBotId: string
          uid: string
          questionId: string
          question: string
          number?: number
        }[]
      }
    /** Drawn as `messages` has it, by its id there. */
    | { type: 'row'; ref: string }
    /** Drawn as `messages` would have it, which leaves it out or tells it only in a group. */
    | { type: 'row'; inline: GatewayThreadMessage }
  )

export type GatewayPresentation = {
  version: typeof GATEWAY_PRESENTATION_VERSION
  rows: GatewayPresentationRow[]
  /** Ids of `messages` no row stands for: item changes the item's own page tells, an ask a newer one
   *  replaced, and work nobody asked for that left nothing. With `rows` it covers all of `messages`
   *  but the `update_group` rows, which `rows` replaces. */
  omitted: string[]
}
