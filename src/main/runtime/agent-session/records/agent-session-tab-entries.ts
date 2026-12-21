import { agentSessionRefusalError } from '../../../../shared/agent-session/failures/agent-session-wire-refusals'
import { structuredAgentSessionTabId } from '../../../../shared/agent-session/view/structured-agent-session-projection'
import { isInternalBotSessionId } from '../../../../shared/bots/bot-internal-session'

/** Tab membership defines visibility; tab and session ids form a one-to-one mapping. */
export class AgentSessionTabTable {
  private readonly sessionByTab = new Map<string, string>()
  private readonly tabBySession = new Map<string, string>()
  /** Live chats with no tab (started in the background, or kept running past their tab's close);
   *  unlike a chat whose tab a person closed, they are still open. */
  private readonly background = new Set<string>()
  /** TEMPORARY, with `backfillBackgroundSessions`: set once chats from before the list are added. */
  backgroundBackfilled = false

  constructor(
    entries: Iterable<readonly [tabId: string, sessionId: string]> = [],
    background: Iterable<string> = []
  ) {
    for (const [tabId, sessionId] of entries) {
      this.put(tabId, sessionId)
    }
    for (const sessionId of background) {
      this.holdInBackground(sessionId)
    }
  }

  tabIdFor(sessionId: string): string | undefined {
    return this.tabBySession.get(sessionId)
  }

  sessionIdFor(tabId: string): string | undefined {
    return this.sessionByTab.get(tabId)
  }

  /** Visible sessions in tab issuance order. */
  sessionIds(): string[] {
    return [...this.sessionByTab.values()]
  }

  entries(): [tabId: string, sessionId: string][] {
    return [...this.sessionByTab.entries()]
  }

  /** Show once, using the reserved id or the id clients derive. */
  show(sessionId: string, tabId?: string): void {
    if (this.tabBySession.has(sessionId)) {
      return
    }
    const derived = structuredAgentSessionTabId(sessionId)
    this.put(tabId ?? derived, sessionId)
  }

  hide(sessionId: string): string | undefined {
    this.background.delete(sessionId)
    const tabId = this.tabBySession.get(sessionId)
    if (tabId !== undefined) {
      this.tabBySession.delete(sessionId)
      this.sessionByTab.delete(tabId)
    }
    return tabId
  }

  /** Take the tab away but keep the chat open. */
  holdInBackground(sessionId: string): void {
    this.hide(sessionId)
    this.background.add(sessionId)
  }

  isInBackground(sessionId: string): boolean {
    return this.background.has(sessionId)
  }

  backgroundSessionIds(): string[] {
    return [...this.background]
  }

  clone(): AgentSessionTabTable {
    const copy = new AgentSessionTabTable(this.sessionByTab, this.background)
    copy.backgroundBackfilled = this.backgroundBackfilled
    return copy
  }

  equals(other: AgentSessionTabTable): boolean {
    const left = this.entries()
    const right = other.entries()
    return (
      this.backgroundBackfilled === other.backgroundBackfilled &&
      this.background.size === other.background.size &&
      [...this.background].every((sessionId) => other.background.has(sessionId)) &&
      left.length === right.length &&
      left.every(([tabId, sessionId], index) => {
        const [otherTabId, otherSessionId] = right[index]
        return tabId === otherTabId && sessionId === otherSessionId
      })
    )
  }

  private put(tabId: string, sessionId: string): void {
    if (isInternalBotSessionId(sessionId)) {
      return
    }
    const owner = this.sessionByTab.get(tabId)
    if (owner !== undefined && owner !== sessionId) {
      throw agentSessionRefusalError('agent_session_conflict', { reason: 'tabIdTaken' })
    }
    this.hide(sessionId)
    this.sessionByTab.set(tabId, sessionId)
    this.tabBySession.set(sessionId, tabId)
  }
}
