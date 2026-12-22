// Keeps one Needs you item per open conflict, and hears the owner's answer wherever it was given.
import {
  conflictCardContext,
  conflictCardTitle,
  conflictOptions
} from '../../shared/collab/conflict-choices'
import type { ConsensusEntry, ConsensusNeedsYou } from '../../shared/collab/consensus-ledger'
import { sliceAtCodeUnitLimit } from '../../shared/text/surrogate-safe-text-slice'
import type { BotItemsRemote } from '../bots/bot-items-ops'

export type CollabItems = {
  store: () => Pick<BotItemsRemote, 'add' | 'set' | 'close' | 'events' | 'get' | 'markMailSent'>
  changed: (items: { uid: string; ownerBotId: string }[]) => void
  onChanged: (listener: (uids: readonly string[]) => void) => () => void
  /** The bot holds the item for the owner; it must not be woken by the answer. */
  suppressMail: (uid: string) => () => void
}

export type CollabNeedsYouPorts = {
  items: () => CollabItems | null
  /** The local bot that holds decisions for the owner, or null when there is none. */
  botId: () => string | null
  homeChatOf: (botId: string) => Promise<string>
  entryOf: (projectId: string, id: string) => ConsensusEntry | undefined
  link: (projectId: string, id: string, needsYou: ConsensusNeedsYou | null) => void
  onReply: (projectId: string, id: string, reply: string) => void
  now?: () => number
}

/** Enough for a card that was asked again many times; the last ask and its answer are at the end. */
const MAX_EVENTS = 200

export class CollabNeedsYouBridge {
  /** How to stop listening to each item, by its uid. */
  private readonly watches = new Map<string, () => void>()
  private readonly work = new Map<string, Promise<void>>()

  constructor(private readonly ports: CollabNeedsYouPorts) {}

  /** Makes the item for an open conflict, or asks it again in the conflict's present words. */
  show(projectId: string, id: string): Promise<void> {
    return this.inOrder(id, async () => {
      const entry = this.ports.entryOf(projectId, id)
      const items = this.ports.items()
      if (entry?.state !== 'conflicting' || !entry.challenge || !items) {
        return
      }
      const existing = entry.needsYou && (await this.openItem(items, entry.needsYou.itemUid))
      const needsYou = existing ? entry.needsYou : await this.create(items, entry)
      if (!needsYou) {
        return
      }
      this.watch(items, projectId, id, needsYou.itemUid)
      if (!existing) {
        this.ports.link(projectId, id, needsYou)
      }
      await this.ask(items, needsYou, entry)
      // The owner can decide in the sidebar while the item is being made.
      if (this.ports.entryOf(projectId, id)?.state !== 'conflicting') {
        await this.closeItem(items, needsYou, 'Decided.')
      }
    })
  }

  /** Watches a card made before this host started, and takes an answer given in the meantime. */
  resume(projectId: string, id: string): Promise<void> {
    return this.inOrder(id, async () => {
      const entry = this.ports.entryOf(projectId, id)
      const items = this.ports.items()
      if (entry?.state !== 'conflicting' || !entry.needsYou || !items) {
        return
      }
      this.watch(items, projectId, id, entry.needsYou.itemUid)
      await this.readAnswer(projectId, id, entry.needsYou.itemUid)
    })
  }

  /** Closes the card of a settled conflict. */
  settle(id: string, needsYou: ConsensusNeedsYou | null, conclusion: string): Promise<void> {
    return this.inOrder(id, async () => {
      const items = this.ports.items()
      if (items && needsYou) {
        await this.closeItem(items, needsYou, conclusion)
      }
    })
  }

  dispose(): void {
    this.watches.forEach((stop) => stop())
    this.watches.clear()
  }

  /** Work on one conflict's card runs one step at a time, so two reports never make two cards. */
  private inOrder(id: string, step: () => Promise<void>): Promise<void> {
    const next = (this.work.get(id) ?? Promise.resolve()).then(step).catch((error: unknown) => {
      console.warn('[collab] could not update the decision item', error)
    })
    this.work.set(id, next)
    void next.then(() => {
      if (this.work.get(id) === next) {
        this.work.delete(id)
      }
    })
    return next
  }

  private now(): number {
    return this.ports.now?.() ?? Date.now()
  }

  private async openItem(items: CollabItems, uid: string): Promise<boolean> {
    const record = await items.store().get(uid)
    return Boolean(record && record.status !== 'done' && record.status !== 'canceled')
  }

  private async create(
    items: CollabItems,
    entry: ConsensusEntry
  ): Promise<ConsensusNeedsYou | null> {
    const botId = this.ports.botId()
    if (!botId || !entry.challenge) {
      return null
    }
    const chatId = await this.ports.homeChatOf(botId)
    const { uid } = await items.store().add(
      {
        ownerBotId: botId,
        chatId,
        source: { kind: 'home', title: 'Home Chat' },
        title: conflictCardTitle(entry.challenge),
        status: 'working',
        links: [],
        actsForAccounts: null
      },
      { kind: 'bot', botId, chatId }
    )
    return { botId, itemUid: uid }
  }

  private async ask(
    items: CollabItems,
    { botId, itemUid }: ConsensusNeedsYou,
    entry: ConsensusEntry
  ): Promise<void> {
    if (!entry.challenge) {
      return
    }
    await items.store().set(
      itemUid,
      {
        title: conflictCardTitle(entry.challenge),
        status: 'needs_you',
        ask: {
          context: conflictCardContext(entry.challenge),
          intent: 'decision',
          questions: [
            {
              prompt: sliceAtCodeUnitLimit(entry.challenge.question, 500),
              options: conflictOptions(entry.challenge).map(({ label }) => ({ label }))
            }
          ]
        }
      },
      { kind: 'bot', botId, chatId: await this.ports.homeChatOf(botId) }
    )
    items.changed([{ uid: itemUid, ownerBotId: botId }])
  }

  private async closeItem(
    items: CollabItems,
    { botId, itemUid }: ConsensusNeedsYou,
    note: string
  ): Promise<void> {
    if (await this.openItem(items, itemUid)) {
      const chatId = await this.ports.homeChatOf(botId)
      await items
        .store()
        .close(itemUid, 'done', note, { kind: 'bot', botId, chatId }, undefined, this.now(), {
          ownerGate: false
        })
      items.changed([{ uid: itemUid, ownerBotId: botId }])
    }
    this.unwatch(itemUid)
  }

  private unwatch(itemUid: string): void {
    this.watches.get(itemUid)?.()
    this.watches.delete(itemUid)
  }

  private watch(items: CollabItems, projectId: string, id: string, itemUid: string): void {
    if (this.watches.has(itemUid)) {
      return
    }
    const allowMail = items.suppressMail(itemUid)
    const stopListening = items.onChanged((uids) => {
      if (uids.includes(itemUid)) {
        void this.inOrder(id, () => this.readAnswer(projectId, id, itemUid))
      }
    })
    this.watches.set(itemUid, () => {
      stopListening()
      allowMail()
    })
  }

  private async readAnswer(projectId: string, id: string, itemUid: string): Promise<void> {
    const items = this.ports.items()
    const entry = this.ports.entryOf(projectId, id)
    if (!items || entry?.state !== 'conflicting' || entry.needsYou?.itemUid !== itemUid) {
      return
    }
    const record = await items.store().get(itemUid)
    const events = record ? await items.store().events(itemUid, 0, MAX_EVENTS) : []
    const lastAsk = events.findLastIndex((event) => event.data.ask !== undefined)
    const reply = events
      .slice(lastAsk + 1)
      .find(
        (event) =>
          event.actor.kind === 'owner' &&
          event.kind === 'commented' &&
          typeof event.data.text === 'string' &&
          event.data.text.trim().length > 0
      )
    if (reply && lastAsk !== -1) {
      await items.store().markMailSent([reply.id])
      this.ports.onReply(projectId, id, String(reply.data.text))
      return
    }
    const dismissed = events
      .slice(lastAsk + 1)
      .some((event) => event.actor.kind === 'owner' && event.data.cause === 'dismissed')
    if (dismissed) {
      // The item only held this question, so nothing is left for the bot to carry on with.
      await this.closeItem(items, entry.needsYou, 'Dismissed.')
    }
    if (dismissed || !record || record.status === 'done' || record.status === 'canceled') {
      // The card went away without a decision; the sidebar row offers the choices instead.
      this.unwatch(itemUid)
      this.ports.link(projectId, id, null)
    }
  }
}
