// Which bots' own pictures a directory pass carries, and how. A server that takes pictures gets each one
// once, within the budget it gave; after that a pass names the copy the server keeps by its digest, so the
// keepalive never sends a picture again. A server that doesn't say it takes pictures gets none.
import type {
  BotPicturesCapability,
  RegisteredBotSnapshot
} from '../../../shared/conversations/group-wire'
import { ChatRequestError } from '../../people/chat/chat-sync-client'
import type { SharedBotPicture } from '../bot-shared-picture'

// Pictures still owed after a pass (a new server, a spent budget) go in passes this soon after, a few in
// a row; then the keepalive takes over.
const FOLLOW_UP_MS = 250
const MAX_FOLLOW_UPS = 3

/** "Keep the picture you store for this bot, whose SHA-256 is this." */
const KEEP_PREFIX = 'knotport-picture:'
const KEEP_REFERENCE = /^knotport-picture:([0-9a-f]{64})$/

export type SharedPictureSend = SharedBotPicture | { kind: 'keep'; digest: string }

/** What a directory answer says about pictures: whether this server takes them, and the digest of the
 *  picture it stores for each bot it answered for (null when it stores none). */
export type DirectoryPictureAnswer = {
  capability: BotPicturesCapability | null
  stored: ReadonlyMap<string, string | null>
}

export function keepReference(digest: string): string {
  return KEEP_PREFIX + digest
}

export function directoryPictureAnswer(
  bots: readonly Pick<RegisteredBotSnapshot, 'bot_id' | 'avatar_descriptor'>[],
  capability: BotPicturesCapability | null | undefined
): DirectoryPictureAnswer {
  const stored = new Map<string, string | null>()
  for (const bot of bots) {
    const asset =
      bot.avatar_descriptor.source === 'uploaded' ? bot.avatar_descriptor.uploaded_asset : null
    stored.set(bot.bot_id, KEEP_REFERENCE.exec(asset ?? '')?.[1] ?? null)
  }
  return { capability: capability ?? null, stored }
}

export type PicturePass = {
  sends: ReadonlyMap<string, SharedPictureSend>
  /** Takes the server's answer. True when pictures are still owed and a pass should follow at once. */
  settle(answer: DirectoryPictureAnswer | undefined): boolean
  /** A request the server refused as invalid or too large is never sent with these pictures again. */
  failed(error: unknown): void
}

export class BotPictureShare {
  private capability: BotPicturesCapability | null = null
  /** The bots the last answer covered: only those can take a picture. */
  private answered: ReadonlySet<string> = new Set()
  /** Per bot, the digest of the picture the server stores. */
  private readonly stored = new Map<string, string>()
  /** Per bot, a picture the server refused: not sent again until the picture changes. */
  private readonly refused = new Map<string, string>()
  /** Per bot, a picture the server lost once; losing it again counts as a refusal. */
  private readonly lost = new Map<string, string>()
  /** Passes in a row that asked for the next one soon. */
  private followUps = 0

  /** Another account, or none: nothing known about one server's pictures carries over. */
  reset(): void {
    this.capability = null
    this.answered = new Set()
    this.followUps = 0
    for (const kept of [this.stored, this.refused, this.lost]) {
      kept.clear()
    }
  }

  /** How soon the next pass should go while pictures are owed; null leaves it to the keepalive. */
  nextPassMs(): number | null {
    return this.followUps > 0 ? FOLLOW_UP_MS : null
  }

  plan(
    bots: readonly { id: string }[],
    pictures: ReadonlyMap<string, SharedBotPicture> | undefined
  ): PicturePass {
    // Only a pass that settles with pictures still owed asks for the next one soon.
    const followUps = this.followUps
    this.followUps = 0
    const present = new Set(bots.map((bot) => bot.id))
    for (const kept of [this.stored, this.refused, this.lost]) {
      for (const id of kept.keys()) {
        if (!present.has(id)) {
          kept.delete(id)
        }
      }
    }
    const sends = new Map<string, SharedPictureSend>()
    const capability = this.capability
    let budget = capability?.max_request_bytes ?? 0
    let deferred = false
    for (const [id, picture] of pictures ?? []) {
      if (!present.has(id)) {
        continue
      }
      // A shipped drawing goes by name to any server: one that doesn't know names shows the face.
      if (picture.kind === 'drawing') {
        sends.set(id, picture)
        continue
      }
      const stored = this.stored.get(id)
      if (!capability || this.refused.get(id) === picture.digest) {
        continue
      }
      if (stored === picture.digest) {
        sends.set(id, { kind: 'keep', digest: stored })
        continue
      }
      if (picture.dataUrl.length > capability.max_data_url_bytes || !this.answered.has(id)) {
        continue
      }
      if (picture.dataUrl.length <= budget) {
        sends.set(id, picture)
        budget -= picture.dataUrl.length
        continue
      }
      // Over this request's budget: it goes in the pass that follows, keeping any older picture until then.
      deferred = true
      if (stored) {
        sends.set(id, { kind: 'keep', digest: stored })
      }
    }
    return {
      sends,
      settle: (answer) => {
        const owed = this.settle(sends, pictures, deferred, answer)
        this.followUps = owed && followUps < MAX_FOLLOW_UPS ? followUps + 1 : 0
        return owed
      },
      failed: (error) => this.failed(sends, error)
    }
  }

  private settle(
    sends: ReadonlyMap<string, SharedPictureSend>,
    pictures: ReadonlyMap<string, SharedBotPicture> | undefined,
    deferred: boolean,
    answer: DirectoryPictureAnswer | undefined
  ): boolean {
    this.capability = answer?.capability ?? null
    this.answered = new Set(answer?.stored.keys())
    for (const [id, digest] of answer?.stored ?? []) {
      const sent = sends.get(id)
      if (sent?.kind === 'picture' && digest !== sent.digest) {
        this.refused.set(id, sent.digest)
      } else if (sent?.kind === 'keep' && digest !== sent.digest) {
        if (this.lost.get(id) === sent.digest) {
          this.refused.set(id, sent.digest)
        }
        this.lost.set(id, sent.digest)
      } else if (sent?.kind === 'keep') {
        // Kept again: only losses with no kept pass between them count as twice.
        this.lost.delete(id)
      }
      if (digest) {
        this.stored.set(id, digest)
      } else {
        this.stored.delete(id)
      }
    }
    const capability = this.capability
    if (!capability) {
      return false
    }
    return (
      deferred ||
      [...(pictures ?? [])].some(
        ([id, picture]) =>
          picture.kind === 'picture' &&
          this.answered.has(id) &&
          this.stored.get(id) !== picture.digest &&
          this.refused.get(id) !== picture.digest &&
          picture.dataUrl.length <= capability.max_data_url_bytes
      )
    )
  }

  private failed(sends: ReadonlyMap<string, SharedPictureSend>, error: unknown): void {
    const carried = [...sends].filter(([, send]) => send.kind === 'picture')
    if (
      !carried.length ||
      !(error instanceof ChatRequestError) ||
      (error.statusCode !== 400 && error.statusCode !== 413)
    ) {
      return
    }
    // A server rolled back to one that takes no pictures answers this way too: ask it again first.
    this.capability = null
    for (const [id, send] of carried) {
      if (send.kind === 'picture') {
        this.refused.set(id, send.digest)
      }
    }
  }
}
