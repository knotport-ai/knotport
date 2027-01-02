// The Bot Item of work a bot of this computer sent away: whom it waits on and how far that is, and back to
// the owner when the other side could not finish.
import type { AccountId } from '../../../shared/conversations/people'
import type { DelegationId } from '../../../shared/conversations/chat-view'
import type { BotItemWaitsOn } from '../../../shared/bots/bot-item-waits-on'
import type { DelegationSnapshot } from '../../../shared/conversations/delegation-wire'
import type { DelegationItems } from './delegation-items'
import { resolveTurnToolPolicy } from './non-owner-tool-policy'

/** How far the run on work a bot sent away is, as its host last said. */
export type SentDelegationRunPhase = 'working' | 'owner-approval' | 'offline'

/** What a sender's item needs to know of work it sent away. */
export type SentDelegation = Pick<
  DelegationSnapshot,
  | 'delegation_id'
  | 'conversation_id'
  | 'from_kind'
  | 'from_account_id'
  | 'from_bot_id'
  | 'to_account_id'
  | 'to_bot_id'
  | 'state'
> & { hasDiscussion: boolean }

function waitNoteFor(targetName: string, phase: SentDelegationRunPhase | null): string {
  switch (phase) {
    case 'working':
      return `Waiting on ${targetName} · working on it`
    case 'owner-approval':
      return `Waiting on ${targetName} · its owner has yet to approve`
    case 'offline':
      return `Waiting on ${targetName} · its computer is offline`
    case null:
      return `Waiting on ${targetName}`
  }
}

/** The peer bot's work, unless its owner or its computer holds that up. */
function waitsOnFor(phase: SentDelegationRunPhase | null): BotItemWaitsOn {
  return phase === 'owner-approval' ? 'person' : phase === 'offline' ? 'event' : 'dependency'
}

export class SentDelegationItems {
  /** Work sent away and not settled, with the wait its item says. */
  private readonly sent = new Map<
    DelegationId,
    { delegation: SentDelegation; phase: SentDelegationRunPhase | null; note: string | null }
  >()
  /** Failed deliveries already put to the owner: later news of one asks nothing twice. */
  private readonly failuresAsked = new Set<string>()

  constructor(private readonly items: DelegationItems) {}

  /** Has the sender's item say what became of its request: a peer that waits for its own owner, or whose
   *  computer is off, is not working. `readSent` finds a request sent before this computer last started. */
  async syncRun(
    delegationId: DelegationId,
    phase: SentDelegationRunPhase,
    readSent: () => Promise<SentDelegation | null>
  ): Promise<void> {
    const known = this.sent.get(delegationId)
    // Its host says the same every few seconds.
    if (known?.phase === phase) {
      return
    }
    const delegation = known?.delegation ?? (await readSent())
    if (!delegation || !this.isSentFromHere(delegation)) {
      return
    }
    const entry = known ?? { delegation, phase: null, note: null }
    this.sent.set(delegationId, entry)
    entry.phase = phase
    if (
      delegation.hasDiscussion ||
      (delegation.state !== 'requested' && delegation.state !== 'accepted')
    ) {
      return
    }
    const senderBotId = delegation.from_bot_id!
    const itemUid = await this.items.lookupExisting(
      delegation,
      senderBotId,
      delegation.from_account_id
    )
    if (itemUid) {
      await this.sayWaiting(delegation, itemUid)
    }
  }

  private isSentFromHere(delegation: SentDelegation): boolean {
    return (
      delegation.from_kind === 'bot' &&
      delegation.from_bot_id !== null &&
      delegation.from_account_id === this.items.ports.ownerAccountId() &&
      this.items.ports.isLocalBot(delegation.from_bot_id) &&
      // Same bot is already guarded by anti-self-handoff; never double-project.
      delegation.to_bot_id !== delegation.from_bot_id
    )
  }

  private targetNameOf(delegation: SentDelegation): string {
    return (
      (delegation.to_bot_id
        ? this.items.ports.resolveBotName?.(delegation.conversation_id, delegation.to_bot_id)
        : null) ??
      this.items.ports.resolveAccountName?.(delegation.to_account_id) ??
      delegation.to_bot_id ??
      delegation.to_account_id
    )
  }

  private async sayWaiting(delegation: SentDelegation, itemUid: string): Promise<void> {
    const entry = this.sent.get(delegation.delegation_id)
    const phase = entry?.phase ?? null
    const waitNote = waitNoteFor(this.targetNameOf(delegation), phase)
    if (entry?.note === waitNote) {
      return
    }
    const botId = delegation.from_bot_id!
    await this.items.projector.markWaiting({
      itemUid,
      botId,
      sessionId: await this.items.ports.resolveMemberSessionId(delegation.conversation_id, botId),
      waitNote,
      waitsOn: waitsOnFor(phase)
    })
    if (entry) {
      entry.note = waitNote
    }
  }

  async sync(delegation: DelegationSnapshot, ownerAccountId: AccountId): Promise<string | null> {
    const sent: SentDelegation = { ...delegation, hasDiscussion: Boolean(delegation.discussion) }
    if (!this.isSentFromHere(sent)) {
      return null
    }
    const senderBotId = delegation.from_bot_id!
    const known = this.sent.get(delegation.delegation_id)
    this.sent.set(delegation.delegation_id, {
      delegation: sent,
      // Whoever accepted it is at work; asked again, it has yet to be picked up.
      phase:
        delegation.state === 'accepted'
          ? 'working'
          : known?.delegation.state === delegation.state
            ? known.phase
            : null,
      note: known?.delegation.state === 'asked_back' ? null : (known?.note ?? null)
    })
    const sessionId = await this.items.ports.resolveMemberSessionId(
      delegation.conversation_id,
      senderBotId
    )
    const targetName = this.targetNameOf(sent)
    const policy = resolveTurnToolPolicy({
      conversation_id: delegation.conversation_id,
      trigger_message_id: delegation.origin_message_id,
      trigger_message_sequence: 1,
      bot_id: senderBotId,
      owner_account_id: ownerAccountId,
      requester_account_id: ownerAccountId,
      requester_display_name: '',
      is_owner_request: true,
      is_requester_owner_contact: true,
      trigger_kind: 'delegation',
      joined_in: false
    })

    const key = this.items.cacheKey(delegation.delegation_id, senderBotId)
    let itemUid = await this.items.lookupExisting(delegation, senderBotId, ownerAccountId)

    if (!itemUid) {
      const conv = this.items.ports.resolveConversationInfo(delegation.conversation_id)
      itemUid = await this.items.projector.startRunItem({
        botId: senderBotId,
        sessionId,
        conversationId: delegation.conversation_id,
        conversationKind: conv.kind,
        conversationTitle: conv.title,
        triggerText: delegation.details
          ? `${delegation.subject}\n\n${delegation.details}`
          : delegation.subject,
        subject: delegation.subject,
        policy,
        originMessageId: delegation.origin_message_id,
        delegationId: delegation.delegation_id
      })
      this.items.remember(key, itemUid)
    }

    if (await this.items.discussions.sync(delegation, { itemUid, botId: senderBotId, sessionId })) {
      return itemUid
    }
    switch (delegation.state) {
      case 'requested':
      case 'accepted':
        await this.sayWaiting(sent, itemUid)
        break
      case 'asked_back':
        await this.items.projector.markNeedsOwner({
          itemUid,
          botId: senderBotId,
          sessionId,
          question: delegation.question_text ?? delegation.subject,
          context: `Question from ${targetName} on "${delegation.subject}"`,
          intent: 'decision'
        })
        break
      case 'done':
        await this.items.projector.completeDone({
          itemUid,
          botId: senderBotId,
          sessionId,
          summary: delegation.result_text ?? `Completed by ${targetName}.`,
          policy
        })
        this.items.settled(key)
        this.sent.delete(delegation.delegation_id)
        break
      case 'failed':
        // Nobody decided against it, so what happens next is still the owner's to say.
        if (!this.failuresAsked.has(key)) {
          this.failuresAsked.add(key)
          const reason = delegation.decline_reason?.trim()
          await this.items.projector.markNeedsOwner({
            itemUid,
            botId: senderBotId,
            sessionId,
            question: reason
              ? `${targetName} couldn't finish: ${reason}`
              : `${targetName} couldn't finish this. What next?`,
            context: `Asked of ${targetName}: "${delegation.subject}"`,
            intent: 'decision'
          })
        }
        this.sent.delete(delegation.delegation_id)
        break
      case 'withdrawn':
      case 'declined':
        await this.items.projector.cancelItem({
          itemUid,
          botId: senderBotId,
          sessionId,
          reason:
            delegation.decline_reason ??
            (delegation.state === 'withdrawn' ? 'Withdrawn' : `Declined by ${targetName}`),
          policy
        })
        this.items.settled(key)
        this.sent.delete(delegation.delegation_id)
        break
    }

    return itemUid
  }
}
