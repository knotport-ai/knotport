import type { BotItemsRemote } from './bot-items-ops'
import type { BotItemMail, BotItemRecord } from './bot-items-schema'

/** Lightweight local pub/sub & mail-suppression tracker for pre-execution `Needs you` gates. */
export class BotItemOwnerWatch {
  private readonly listeners = new Set<(uids: readonly string[]) => void>()
  private readonly suppressedMailUids = new Set<string>()

  onChanged(listener: (uids: readonly string[]) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  suppressMail(uid: string): () => void {
    this.suppressedMailUids.add(uid)
    return () => this.suppressedMailUids.delete(uid)
  }

  isMailSuppressed(uid: string): boolean {
    return this.suppressedMailUids.has(uid)
  }

  notify(items: readonly Pick<BotItemRecord, 'uid'>[]): void {
    if (this.listeners.size === 0 || items.length === 0) {
      return
    }
    const uids = items.map((item) => item.uid)
    for (const listener of this.listeners) {
      listener(uids)
    }
  }

  clear(): void {
    this.listeners.clear()
    this.suppressedMailUids.clear()
  }
}

/** Send every page of owed item mail, moving past a mail that fails so the rest still go. */
export async function sendOwedBotItemMailOnce(
  store: BotItemsRemote,
  sendMail: (mail: BotItemMail) => Promise<boolean>,
  onError: (error: unknown) => void
): Promise<void> {
  let after = 0
  for (;;) {
    const { mails, through } = await store.owedMail(after)
    if (through === null) {
      return
    }
    const sent: number[] = []
    for (const mail of mails) {
      try {
        if (await sendMail(mail)) {
          sent.push(...mail.changes.map(({ event }) => event.id))
        }
      } catch (error) {
        // Left owed: the next write or startup sends it under the same id.
        onError(error)
      }
    }
    if (sent.length > 0) {
      await store.markMailSent(sent)
    }
    after = through
  }
}
