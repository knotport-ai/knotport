// The store of the profile that is active now. It is read before anything is put away there: what that
// takes the place of is then at hand, and can be put back as it was should the disk fail.
import { ATTENTION_STORE_OPS, type AttentionStoreRemote } from './attention-store-ops'

const LEFT = 'Another profile is the active one now'

export type ActiveStore = { readonly path: string; readonly calls: AttentionStoreRemote }

/** Each is one profile's, from when that becomes the active one until another does. */
type Opened = ActiveStore & {
  /** Its calls for a turn of the host's. */
  readonly inTurn: AttentionStoreRemote
  reading?: Promise<void>
  isRead: boolean
}

export class StoreAtHand {
  private opened: Opened | null = null

  constructor(
    private readonly host: {
      active: () => ActiveStore
      /** Takes in what this one has. */
      read: (store: ActiveStore) => Promise<void>
      /** Lets go of all that is at hand of this one. */
      leave: (store: ActiveStore) => void
    }
  ) {}

  /** The one all that is at hand is about, also when another has just become the active one. */
  get atHand(): Opened | null {
    return this.opened
  }

  /** The active one. What is at hand of another is let go. */
  current(): Opened {
    const { path, calls } = this.host.active()
    if (this.opened?.path === path) {
      return this.opened
    }
    const left = this.opened
    const opened: Opened = {
      path,
      calls,
      inTurn: callsWhile(calls, () => this.current() === opened),
      isRead: false
    }
    this.opened = opened
    if (left) {
      this.host.leave(left)
    }
    return opened
  }

  /** The active one, once it was read. */
  async load(): Promise<AttentionStoreRemote> {
    for (;;) {
      const store = this.current()
      if (store.isRead) {
        return store.inTurn
      }
      await this.read(store)
    }
  }

  /** Makes this call once that store was read, and all such calls in the order they were asked for. One that
   *  was left before it was read gets none. */
  onceRead<T>(store: Opened, call: () => Promise<T>): Promise<T> {
    return store.isRead
      ? call()
      : this.read(store).then(() => {
          if (this.opened !== store) {
            throw new Error(LEFT)
          }
          return call()
        })
  }

  private read(store: Opened): Promise<void> {
    if (!store.reading) {
      store.reading = this.host.read(store)
      store.reading.then(
        // Before any of the calls that wait for it, so none that comes later overtakes them.
        () => void (store.isRead = true),
        // Whoever needs it next tries again.
        () => void (store.reading = undefined)
      )
    }
    return store.reading
  }
}

/** The same calls, which fail once this is no longer so. By then what is asked of the one profile's store may
 *  go by another's files, and what it answers says nothing of what is at hand. */
function callsWhile(calls: AttentionStoreRemote, isSo: () => boolean): AttentionStoreRemote {
  const whileSo = async (call: () => Promise<unknown>): Promise<unknown> => {
    const answer = isSo() ? await call() : undefined
    if (!isSo()) {
      throw new Error(LEFT)
    }
    return answer
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: each op forwards its own arguments to the call of that name, whose answer it gives unchanged.
  return Object.fromEntries(
    ATTENTION_STORE_OPS.map((op) => {
      const call: (...args: never[]) => Promise<unknown> = calls[op]
      return [op, (...args: never[]) => whileSo(() => call(...args))]
    })
  ) as unknown as AttentionStoreRemote
}
