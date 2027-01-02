// The invite link the operating system handed over, kept on disk until it is used or dismissed: signing
// in can take a restart or another day. The link opens something for whoever holds it, so the file is
// the owner's alone and nothing here may write the link to a log.
import { readFile, rm } from 'node:fs/promises'
import { z } from 'zod'
import { INVITE_TEXT_MAX_LENGTH, inviteKeyOf } from '../../shared/invites/invite-link'
import type { PendingInvite } from '../../shared/invites/invite-view'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import { writeAtomicSecureJsonAsync } from '../filesystem/atomic-secure-json'

// A link nobody opened for this long is deleted here. Links Knotport makes today end by then; an old group
// link without an end still works, but has to be opened again.
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1_000

const SavedInvite = lazyZodSchema(() =>
  z.object({
    invite: z
      .string()
      .max(INVITE_TEXT_MAX_LENGTH)
      .refine((invite) => inviteKeyOf(invite) !== null),
    savedAt: z.number()
  })
)
type SavedInvite = z.infer<typeof SavedInvite>

export class PendingInviteStore {
  private saved: SavedInvite | null = null
  private fresh = false
  private loaded: Promise<void> | null = null
  private writes: Promise<void> = Promise.resolve()
  private accepting: { key: string | null; settled: Promise<void> } | null = null

  constructor(
    private readonly file: () => string,
    private readonly now: () => number = Date.now
  ) {}

  /** The newest link replaces an older one that is still waiting. */
  save(invite: string): Promise<void> {
    // The file on disk is older than this link, so it must not be read over it.
    this.loaded = Promise.resolve()
    this.saved = { invite, savedAt: this.now() }
    this.fresh = true
    return this.write()
  }

  async peek(): Promise<PendingInvite | null> {
    await this.forgetExpired()
    while (this.accepting && this.saved && inviteKeyOf(this.saved.invite) === this.accepting.key) {
      await this.accepting.settled
    }
    if (!this.saved) {
      return null
    }
    const { fresh } = this
    this.fresh = false
    return { invite: this.saved.invite, fresh }
  }

  /** Deletes a link that waited too long, so it does not stay readable on disk. */
  async forgetExpired(): Promise<void> {
    this.loaded ??= this.load()
    await this.loaded
    if (this.saved && this.now() - this.saved.savedAt > MAX_AGE_MS) {
      this.saved = null
      await this.write()
    }
  }

  /** Deletes the link as soon as it was accepted, whatever becomes of the account or window that asked.
   *  Until that is known, nobody else is offered it. */
  async accept<T>(invite: string, run: () => Promise<T>): Promise<T> {
    const accepted = run().then(async (value) => {
      await this.clear(invite)
      return value
    })
    const accepting = {
      key: inviteKeyOf(invite),
      settled: accepted.then(
        () => {},
        () => {}
      )
    }
    this.accepting = accepting
    try {
      return await accepted
    } finally {
      if (this.accepting === accepting) {
        this.accepting = null
      }
    }
  }

  async clear(invite: string): Promise<void> {
    this.loaded ??= this.load()
    await this.loaded
    if (this.saved && inviteKeyOf(this.saved.invite) === inviteKeyOf(invite)) {
      this.saved = null
      await this.write()
    }
  }

  private async load(): Promise<void> {
    let text: string
    try {
      text = await readFile(this.file(), 'utf8')
    } catch {
      return
    }
    const saved = savedInviteOf(text)
    // A link can arrive while the file is being read.
    this.saved ??= saved
    if (!this.saved) {
      // Nothing to open, but it may still hold a link.
      await this.write()
    }
  }

  private write(): Promise<void> {
    this.writes = this.writes.then(async () => {
      const { saved } = this
      try {
        await (saved
          ? writeAtomicSecureJsonAsync(this.file(), saved)
          : rm(this.file(), { force: true }))
      } catch {
        console.warn('[invites] Could not update the saved invite link')
      }
    })
    return this.writes
  }
}

function savedInviteOf(text: string): SavedInvite | null {
  try {
    const parsed = SavedInvite.safeParse(JSON.parse(text))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}
