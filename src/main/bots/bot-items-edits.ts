// Making an item and changing its fields or status. A status move can carry a comment (Needs you
// must: it is the question); any other status clears that question. A closed item reopens here.
import { randomUUID } from 'node:crypto'
import { assertBotItemSetInput, assertBotItemVersion, WAIT_WORDS } from './bot-item-edit-validation'
import { botItemEventId, isOpenBotItemStatus } from '../../shared/bots/bot-items'
import { BotItemError } from './bot-item-error'
import {
  assertBotItemAddable,
  assertBotItemText,
  assertCheckedLinksUnchanged,
  botItemCommentData,
  botItemWaitText,
  linkWords,
  resolveBotItemCloseFields,
  uniqueBotItemLinks,
  mailsItemChat,
  type BotItemAddInput,
  type BotItemBotActor,
  type BotItemOwnerActor,
  type BotItemSetInput,
  type BotItemWriteOutcome
} from './bot-items-input'
import { itemRef } from './bot-item-supersedes'
import { BotItemDeliveryLinks } from './bot-item-delivery-links'
import type { BotItemRecord } from './bot-items-schema'
import { assertBotItemAcceptance, hasBotItemDeliverableEvidence } from './bot-item-acceptance'
import { adoptBotItemLineage } from './bot-item-lineage-table'
import type { BotItemLineage } from '../../shared/bots/bot-item-lineage'
import { nextBotItemDeliveryRevision } from './bot-item-delivery-ledger'

export { assertBotItemVersion }

type TextField = 'title' | 'description' | 'doneMeans'

export class BotItemsEdits extends BotItemDeliveryLinks {
  private readonly archivedNumbers = this.db
    .prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'legacy_people_items'")
    .get()

  add(input: BotItemAddInput, actor: BotItemBotActor, now = Date.now()): BotItemWriteOutcome {
    const links = uniqueBotItemLinks(input.links)
    assertBotItemAddable({ ...input, links })
    if (input.selfClosing && links.some((link) => link.kind === 'dispatch' || link.kind === 'pr')) {
      throw new BotItemError(
        'invalid_argument',
        "An item with a worker or PR is deliverable: it closes on your owner's acceptance, so leave off --self-closing."
      )
    }
    return this.transaction(() => {
      const added = this.insertItem({ ...input, links }, actor, now)
      // Only its own chat's: another bot's, or another chat's, are not the caller's to weigh.
      const own = input.ownerBotId === actor.botId && input.chatId === actor.chatId
      const siblings = own ? this.siblingsOf(this.requireItem(added.uid)) : []
      const beside = input.actsForAccounts ? null : this.besideAdded(added.uid, input, links, now)
      return {
        ...added,
        ...(siblings.length > 0 ? { siblings } : {}),
        ...(beside ? { beside } : {})
      }
    })
  }

  ownerRename(
    uid: string,
    title: string,
    expectedVersion: number,
    actor: BotItemOwnerActor,
    now = Date.now()
  ): BotItemWriteOutcome {
    const name = title.trim()
    assertBotItemText('title', name)
    if (!name) {
      throw new BotItemError('invalid_argument', 'An item title cannot be empty.')
    }
    return this.transaction(() => {
      const item = this.requireItem(uid)
      assertBotItemVersion(item, expectedVersion)
      if (item.title === name) {
        return { uid, eventId: null }
      }
      const fields = { title: { from: item.title, to: name } }
      this.writeFields(item, fields)
      return { uid, eventId: this.appendEvent(uid, 'edited', actor, { fields }, false, now) }
    })
  }

  /** Records what an item turned out to be part of. The first answer stands; true when it wrote one. */
  adoptLineage(uid: string, lineage: BotItemLineage): boolean {
    return this.transaction(() => {
      this.requireItem(uid)
      return adoptBotItemLineage(this.db, uid, lineage)
    })
  }

  protected insertItem(
    input: BotItemAddInput,
    actor: BotItemBotActor,
    now: number
  ): BotItemWriteOutcome {
    const uid = input.uid ?? randomUUID()
    const replaced = this.supersedable(input.supersedes, actor)
    const next = this.db
      .prepare(`SELECT MAX(
      COALESCE((SELECT MAX(number) FROM items), 0),
      ${this.archivedNumbers ? 'COALESCE((SELECT MAX(number) FROM legacy_people_items), 0)' : '0'}
    ) + 1 AS next`)
      .get()
    this.db
      .prepare(
        `INSERT INTO items (uid, number, owner_bot_id, chat_id, source, made_by, acts_for_accounts,
           title, description, done_means, status, version, last_event_id, last_activity_at,
           created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?)`
      )
      .run(
        uid,
        Number(next?.next ?? 1),
        input.ownerBotId,
        input.chatId,
        JSON.stringify(input.source),
        input.madeBy ? JSON.stringify(input.madeBy) : null,
        input.actsForAccounts
          ? JSON.stringify([...new Set(input.actsForAccounts)].toSorted())
          : null,
        input.title,
        input.description ?? null,
        input.doneMeans ?? null,
        input.status,
        now,
        now,
        now
      )
    const eventId = this.appendEvent(
      uid,
      'made',
      actor,
      {
        title: input.title,
        status: input.status,
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.doneMeans !== undefined ? { doneMeans: input.doneMeans } : {}),
        ...(input.links.length > 0 ? { links: input.links.map(linkWords) } : {}),
        ...(input.startedIn ? { startedIn: input.startedIn } : {}),
        ...(input.actsFor ? { actsFor: input.actsFor } : {}),
        ...(input.selfClosing ? { selfClosing: true } : {}),
        ...(replaced.length > 0 ? { supersedes: replaced.map(itemRef) } : {})
      },
      false,
      now
    )
    this.insertLinks(uid, input.links, eventId)
    if (input.lineage) {
      adoptBotItemLineage(this.db, uid, input.lineage)
    }
    const superseded = this.supersede(replaced, itemRef(this.requireItem(uid)), actor, now)
    return { uid, eventId, created: true, ...(superseded.length > 0 ? { superseded } : {}) }
  }

  set(
    uid: string,
    changes: BotItemSetInput,
    actor: BotItemBotActor,
    now = Date.now()
  ): BotItemWriteOutcome {
    assertBotItemSetInput(changes)
    return this.transaction(() => this.applySet(uid, changes, actor, now))
  }

  /** One `set`, inside its caller's transaction. */
  protected applySet(
    uid: string,
    changes: BotItemSetInput,
    actor: BotItemBotActor,
    now: number
  ): BotItemWriteOutcome {
    const item = this.requireItem(uid)
    this.requireOwnerWrite(item, actor, changes.status)
    assertBotItemVersion(item, changes.expectedVersion)
    const waitNote =
      changes.status === 'waiting' ? botItemWaitText(changes.note, WAIT_WORDS) : undefined
    // The owner's open question never hides behind a quieter status.
    if (waitNote !== undefined && item.status === 'needs_you') {
      throw new BotItemError(
        'invalid_argument',
        `Item ${item.number} waits on your owner's answer. It stays Needs you; put the wait in a comment.`
      )
    }
    this.linkDeliveredPrs(item, changes.linkPrs, actor, now)
    const mail = mailsItemChat(item, actor)
    const fields: Partial<Record<TextField, { from: string | null; to: string | null }>> = {}
    for (const field of ['title', 'description', 'doneMeans'] as const) {
      const value = changes[field]
      // An empty description or done-means clears it; a title is never empty.
      const to = value === undefined ? undefined : value === '' && field !== 'title' ? null : value
      if (to !== undefined && to !== item[field]) {
        fields[field] = { from: item[field], to }
      }
    }
    // `--self-closing` declares a lookup; a worker, PR or attachment on the item overrules it.
    const facts =
      changes.selfClosing !== undefined || (changes.status === 'done' && actor.kind === 'bot')
        ? this.closeFacts(uid, item)
        : null
    const selfClosing =
      facts &&
      changes.selfClosing !== undefined &&
      changes.selfClosing !== facts.declaredSelfClosing
        ? { from: facts.declaredSelfClosing, to: changes.selfClosing }
        : null
    if (facts && changes.selfClosing === true && hasBotItemDeliverableEvidence(facts)) {
      throw new BotItemError(
        'invalid_argument',
        `Item ${item.number} has a worker, PR or attachment, so it is deliverable: it closes on your owner's acceptance (\`knotport bot item deliver ${item.number}\`), not as self-closing.`
      )
    }
    const edited = Object.keys(fields).length > 0 || selfClosing !== null
    const commentText = changes.comment?.trim() ? changes.comment : undefined
    const images = changes.images?.length ? { images: changes.images } : {}
    const intent = changes.ask?.intent ?? changes.intent
    // A delivery is the item's next revision, numbered here so two at once never share one.
    const revision = changes.ask?.delivery
      ? nextBotItemDeliveryRevision(this.db, uid, changes.revision)
      : null
    const replaced = this.supersedable(changes.supersedes, actor, item)
    const commentData =
      commentText !== undefined || changes.ask
        ? {
            ...botItemCommentData(commentText, changes.ask, intent),
            ...(revision ? { revision } : {}),
            ...(replaced.length > 0 ? { supersedes: replaced.map(itemRef) } : {}),
            ...images,
            ...(changes.admittedFiles?.length ? { admittedFiles: changes.admittedFiles } : {}),
            ...(changes.ask && changes.askedInConversation
              ? { askedInConversation: changes.askedInConversation }
              : {})
          }
        : undefined
    // Asking again while already Needs you is a new question, and Waiting on something new a new wait;
    // the same status with nothing new is no change.
    const status =
      changes.status !== undefined &&
      (changes.status !== item.status ||
        (changes.status === 'needs_you' && commentData !== undefined) ||
        (waitNote !== undefined && waitNote !== this.waitText(item)))
        ? changes.status
        : undefined
    if (!edited && status === undefined && commentData === undefined) {
      return { uid, eventId: null, unchanged: true }
    }
    const closing = status === 'done' || status === 'canceled'
    if (closing) {
      assertCheckedLinksUnchanged(item, this.links(item.uid), changes.checkedLinks)
    }
    // A bot's Done needs its owner's acceptance (bot-item-acceptance.ts); the RPC guard checked the same
    // facts first, so this only holds against writes that reach the store another way.
    if (status === 'done' && actor.kind === 'bot' && changes.ownerGate !== false) {
      assertBotItemAcceptance(
        item,
        selfClosing ? { ...facts!, declaredSelfClosing: selfClosing.to } : facts!,
        { force: changes.force, deliveriesClose: changes.deliveriesClose }
      )
    }
    const { closeNote, forceReason } = closing
      ? resolveBotItemCloseFields({
          to: status,
          note: changes.note,
          reason: changes.reason,
          force: changes.force
        })
      : { closeNote: null, forceReason: undefined }
    const moveNote = closing ? closeNote : edited ? null : (changes.note ?? null)
    const move = (question: number | null) => {
      if (waitNote !== undefined) {
        return this.moveToWait(item, waitNote, actor, mail, now)
      }
      this.writeStatus(uid, status!, question, actor, now, closing ? closeNote : null)
      const data = {
        from: item.status,
        to: status,
        ...(moveNote ? { note: moveNote } : {}),
        ...(closing && changes.force ? { forced: true } : {}),
        ...(forceReason ? { forceReason } : {}),
        ...(closing && changes.closedFor ? { actsFor: changes.closedFor } : {})
      }
      return this.appendEvent(uid, 'status', actor, data, mail, now)
    }
    // A reopen comes first, so the edits it allows read after it.
    const reopening = status !== undefined && !isOpenBotItemStatus(item.status)
    let eventId: number | null = reopening ? move(null) : null
    if (edited) {
      this.writeFields(item, fields)
      const note =
        changes.note && status !== 'done' && waitNote === undefined ? { note: changes.note } : {}
      const changed = { ...fields, ...(selfClosing ? { selfClosing } : {}) }
      eventId = this.appendEvent(uid, 'edited', actor, { fields: changed, ...note }, mail, now)
    }
    const comment =
      commentData === undefined
        ? null
        : this.appendEvent(uid, 'commented', actor, commentData, mail, now)
    eventId = comment ?? eventId
    if (status !== undefined && !reopening) {
      eventId = move(comment)
    }
    const delivery =
      revision && comment !== null
        ? { delivery: { deliveryId: botItemEventId(comment), ...revision } }
        : {}
    const superseded = this.supersede(replaced, itemRef(item), actor, now)
    return { uid, eventId, ...delivery, ...(superseded.length > 0 ? { superseded } : {}) }
  }

  private writeFields(
    item: BotItemRecord,
    fields: Partial<Record<TextField, { to: string | null }>>
  ): void {
    const value = (field: TextField) => (fields[field] ? fields[field].to : item[field])
    this.db
      .prepare('UPDATE items SET title = ?, description = ?, done_means = ? WHERE uid = ?')
      .run(value('title') ?? item.title, value('description'), value('doneMeans'), item.uid)
  }
}
