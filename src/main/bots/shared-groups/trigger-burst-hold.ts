// Holds a claimed run while its request is still arriving as several short messages, so the Bot
// answers all of them in one turn. One hold per conversation, requester and Bot.
import { burstDebounceMs, BURST_DEBOUNCE } from '../../../shared/conversations/burst-debounce'
import { projectBurstGroups } from '../../../shared/conversations/burst-group'
import type { ClaimedAgentRunSnapshot } from '../../../shared/conversations/agent-run-wire'
import type { ConversationId, MessageView } from '../../../shared/conversations/chat-view'

/** Runs found waiting at start-up are listed one by one; this lets those of one request meet. */
const CATCH_UP_GATHER_MS = 250
/** An announcement replayed this long after its message was sent has nothing left to wait for. */
const LIVE_MAX_AGE_MS = 60_000
/** How long a finished group is remembered, for a run of it that is announced late. */
const SETTLED_MEMORY_MS = 60_000

export type TriggerBurstSnapshot = {
  parts: readonly MessageView[]
  /** False once anything else was sent, which ends the group. */
  isTail: boolean
}

export type TriggerBurstPorts = {
  readBurst: (args: {
    conversationId: ConversationId
    triggerMessageId: string
  }) => Promise<TriggerBurstSnapshot | null>
  onConversationChanged?: (listener: (conversationId: ConversationId) => void) => () => void
}

export type TriggerBurstOutcome =
  /** Runs the turn, reading the request up to `throughSequence`. */
  | { kind: 'run'; throughSequence?: number }
  /** Another run answers the same request. */
  | { kind: 'covered' }
  | { kind: 'aborted' }

type Member = {
  runId: string
  sequence: number
  joinedIn: boolean
  resolve: (outcome: TriggerBurstOutcome) => void
}

type Hold = {
  key: string
  conversationId: ConversationId
  triggerMessageId: string
  members: Member[]
  startedAt: number
  /** The live arrival of the newest part decides how long to wait from then. */
  lastPartId: string | null
  deadline: number
  timer: ReturnType<typeof setTimeout> | null
  live: boolean
  reading: boolean
  readAgain: boolean
}

type Settled = { runId: string; throughSequence: number; answeredMention: boolean; at: number }

/** Only a person's own message to the Bot may wait for more or be read together with it. */
export function canCoalesceTrigger(claimed: ClaimedAgentRunSnapshot): boolean {
  return (
    (claimed.trigger_kind === 'mention' || claimed.trigger_kind === 'join_in') &&
    !claimed.delegation_id &&
    !claimed.frozen_identity.discussion &&
    Boolean(claimed.trigger_message_id)
  )
}

export class TriggerBurstHolds {
  private readonly holds = new Map<string, Hold>()
  private readonly settled = new Map<string, Settled>()
  private readonly unsubscribe: (() => void) | undefined

  constructor(
    private readonly ports: TriggerBurstPorts,
    private readonly now: () => number = Date.now
  ) {
    this.unsubscribe = ports.onConversationChanged?.((conversationId) => {
      for (const hold of this.holds.values()) {
        if (hold.conversationId === conversationId) {
          void this.refresh(hold)
        }
      }
    })
  }

  /** `live` is false for a run found waiting, whose messages may have been sent long ago. */
  async wait(
    claimed: ClaimedAgentRunSnapshot,
    { live: announced, signal }: { live: boolean; signal: AbortSignal }
  ): Promise<TriggerBurstOutcome> {
    if (!canCoalesceTrigger(claimed)) {
      return { kind: 'run' }
    }
    const conversationId = claimed.conversation_id
    const triggerMessageId = claimed.trigger_message_id
    const burst = await this.ports.readBurst({ conversationId, triggerMessageId }).catch(() => null)
    if (signal.aborted) {
      return { kind: 'aborted' }
    }
    const trigger = burst?.parts.find((part) => part.serverId === triggerMessageId)
    // The turn itself reports a trigger that never synced.
    if (!burst || !trigger || trigger.senderId !== claimed.frozen_identity.requester_account_id) {
      return { kind: 'run' }
    }
    const key = `${conversationId}\n${claimed.frozen_identity.requester_account_id}\n${claimed.bot_id}\n${burst.parts[0]!.clientId}`
    const live = announced && this.now() - Date.parse(trigger.createdAt) < LIVE_MAX_AGE_MS
    const sequence = trigger.serverSeq ?? 0
    const joinedIn =
      claimed.trigger_kind === 'join_in' || Boolean(claimed.frozen_identity.joined_in)
    if (this.isCovered(key, claimed.run_id, sequence, joinedIn)) {
      return { kind: 'covered' }
    }
    return new Promise((resolve) => {
      const member: Member = { runId: claimed.run_id, sequence, joinedIn, resolve }
      const hold = this.holds.get(key) ?? this.open(key, conversationId, triggerMessageId, live)
      hold.members.push(member)
      hold.live ||= live
      signal.addEventListener('abort', () => this.leave(hold, member), { once: true })
      this.schedule(hold, burst)
    })
  }

  dispose(): void {
    this.unsubscribe?.()
    for (const hold of this.holds.values()) {
      if (hold.timer) {
        clearTimeout(hold.timer)
      }
      for (const member of hold.members) {
        member.resolve({ kind: 'aborted' })
      }
    }
    this.holds.clear()
    this.settled.clear()
  }

  private open(
    key: string,
    conversationId: ConversationId,
    triggerMessageId: string,
    live: boolean
  ): Hold {
    const hold: Hold = {
      key,
      conversationId,
      triggerMessageId,
      members: [],
      startedAt: this.now(),
      lastPartId: null,
      deadline: 0,
      timer: null,
      live,
      reading: false,
      readAgain: false
    }
    this.holds.set(key, hold)
    return hold
  }

  private isCovered(key: string, runId: string, sequence: number, joinedIn: boolean): boolean {
    for (const [settledKey, entry] of this.settled) {
      if (this.now() - entry.at > SETTLED_MEMORY_MS) {
        this.settled.delete(settledKey)
      }
    }
    const entry = this.settled.get(key)
    // The run that answers the group may be claimed again after it lost its lease.
    if (entry?.runId === runId) {
      return false
    }
    // Someone who names the Bot is answered even if it had already joined in on the same request.
    return Boolean(
      entry && sequence <= entry.throughSequence && (joinedIn || entry.answeredMention)
    )
  }

  private leave(hold: Hold, member: Member): void {
    const index = hold.members.indexOf(member)
    if (index === -1) {
      return
    }
    hold.members.splice(index, 1)
    member.resolve({ kind: 'aborted' })
    if (hold.members.length === 0) {
      this.close(hold)
    }
  }

  private close(hold: Hold): void {
    if (hold.timer) {
      clearTimeout(hold.timer)
      hold.timer = null
    }
    if (this.holds.get(hold.key) === hold) {
      this.holds.delete(hold.key)
    }
  }

  private async refresh(hold: Hold): Promise<void> {
    if (hold.reading) {
      hold.readAgain = true
      return
    }
    hold.reading = true
    let burst: TriggerBurstSnapshot | null = null
    do {
      hold.readAgain = false
      burst = await this.ports.readBurst(hold).catch(() => null)
    } while (hold.readAgain)
    hold.reading = false
    if (this.holds.get(hold.key) === hold) {
      this.schedule(hold, burst)
    }
  }

  private schedule(hold: Hold, burst: TriggerBurstSnapshot | null): void {
    const last = burst?.parts.at(-1)
    if (!burst || !last || !burst.isTail) {
      this.flush(hold, burst)
      return
    }
    const now = this.now()
    if (last.clientId !== hold.lastPartId) {
      hold.lastPartId = last.clientId
      const item = projectBurstGroups(burst.parts)[0]
      const wait = burstDebounceMs(last, {
        heldMs: now - hold.startedAt,
        ...(item?.kind === 'burst' ? { burst: item.burst } : {})
      })
      const age = hold.live ? 0 : Math.max(0, now - Date.parse(last.createdAt))
      const gather = hold.live || burst.parts.length < 2 ? 0 : CATCH_UP_GATHER_MS
      hold.deadline = Math.min(
        now + Math.max(wait - age, gather),
        hold.startedAt + BURST_DEBOUNCE.maxHoldMs
      )
    }
    if (hold.timer) {
      clearTimeout(hold.timer)
      hold.timer = null
    }
    const left = hold.deadline - now
    if (left <= 0) {
      this.flush(hold, burst)
      return
    }
    hold.timer = setTimeout(() => {
      hold.timer = null
      void this.refresh(hold)
    }, left)
  }

  private flush(hold: Hold, burst: TriggerBurstSnapshot | null): void {
    this.close(hold)
    const newestFirst = hold.members.toSorted((left, right) => right.sequence - left.sequence)
    const lead = newestFirst.find((member) => !member.joinedIn) ?? newestFirst[0]
    if (!lead) {
      return
    }
    const throughSequence = Math.max(lead.sequence, burst?.parts.at(-1)?.serverSeq ?? 0)
    this.settled.set(hold.key, {
      runId: lead.runId,
      throughSequence,
      answeredMention: !lead.joinedIn,
      at: this.now()
    })
    for (const member of hold.members) {
      member.resolve(member === lead ? { kind: 'run', throughSequence } : { kind: 'covered' })
    }
  }
}
