// A forked chat starts with the rows of the chat it was copied from, under the same ids. What one of them
// asks is still the original chat's to answer, so a phone has to be able to tell them from the fork's own.
import { compareAgentJournalItems } from '../../../shared/agent-session/journal/agent-session-journal-position'
import type { AgentJournalRenderItem } from '../../../shared/agent-session/journal/agent-session-journal-types'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { readAgentSessionRecordStore } from '../orchestration/addressing/session-lineage/structured-session-lineage'

/** The last row a fork was copied with, which a page further on does not hold. */
async function lastInherited(
  sessionId: string,
  itemId: string,
  page: readonly AgentJournalRenderItem[]
): Promise<AgentJournalRenderItem | null> {
  const onPage = page.find((item) => item.itemId === itemId)
  if (onPage) {
    return onPage
  }
  try {
    const reads = await getStructuredAgentSessionHost()?.journalReads(sessionId)
    return (await reads?.item(itemId)) ?? null
  } catch {
    console.warn('[gateway] Where a forked chat was copied to could not be read for a phone.')
    return null
  }
}

/** The ids of a page's rows that its chat was copied with. All of them when the end of the copy can't be
 *  found or the chat was deleted meanwhile, so none is taken for the fork's own by mistake. For a page
 *  already read, since a fork's rows are saved together with where they end. */
export async function inheritedRowIds(
  sessionId: string,
  page: readonly AgentJournalRenderItem[]
): Promise<ReadonlySet<string>> {
  const idsOf = (rows: readonly AgentJournalRenderItem[]) =>
    new Set(rows.map(({ itemId }) => itemId))
  const record = readAgentSessionRecordStore()?.getRecord(sessionId)
  if (!record) {
    return idsOf(page)
  }
  const boundary = record.forkedFrom?.childBoundary
  if (boundary?.kind !== 'item') {
    return new Set()
  }
  const last = await lastInherited(sessionId, boundary.itemId, page)
  return idsOf(last ? page.filter((item) => compareAgentJournalItems(item, last) <= 0) : page)
}
