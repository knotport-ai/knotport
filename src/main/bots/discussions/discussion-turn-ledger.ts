// The ledger of one discussion as a running turn reads and adds to it.
import type { DiscussionLedgerRecord } from './discussion-ledger-table'
import { discussionKeyOf, discussionScopeOf, type DiscussionRun } from './discussion-ports'

export type TurnLedger = {
  records: readonly DiscussionLedgerRecord[]
  add: (record: DiscussionLedgerRecord) => Promise<void>
}

export async function openLedger(run: DiscussionRun): Promise<TurnLedger> {
  const scope = discussionScopeOf(run)
  const key = discussionKeyOf(run)
  const records = [...(await run.port.ledger.read(scope, key))]
  return {
    records,
    // Saved before it counts: what can't be recorded never reaches the envoy or the peer.
    add: async (record) => {
      await run.port.ledger.add(scope, key, record)
      records.push(record)
    }
  }
}
