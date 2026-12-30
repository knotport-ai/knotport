// The second half of a yes that was held back because something open may already be that work. Its host
// refuses it with a token for what it told the owner, and only a yes that says the token back starts it
// all the same. The device that told them keeps it, in memory: another device tells them itself.
import type { BotFailure } from './bot-failure-copy'

/** The most one yes says back. */
export const BESIDE_CONFIRM_MAX = 50
/** The answers one device keeps this for. */
const KEPT_MAX = 50
/** A yes this soon after the refusal is the other half of a double click, not an answer to what it says. */
export const BESIDE_READ_MS = 800

/** Only what a host gave out goes back to it, so one from before this never sees the field. */
export type BesideConfirm = { confirmBeside?: string[] }

export type BesideConfirmations = {
  /** What a yes to these says back. `about`: ids of what is said yes to. */
  fields: (about: readonly string[]) => BesideConfirm
  /** Their yes failed, and its owner is shown why. */
  told: (about: readonly string[], error: unknown) => void
  /** Sends a yes with the first, and keeps the second. */
  sayYes: <T>(about: readonly string[], send: (confirm: BesideConfirm) => Promise<T>) => Promise<T>
}

export function createBesideConfirmations(
  failureOf: (error: unknown) => BotFailure | null,
  now: () => number = () => Date.now()
): BesideConfirmations {
  const kept = new Map<string, { tokens: string[]; at: number }>()
  const fields = (about: readonly string[]): BesideConfirm => {
    const read = about.flatMap((id) => {
      const entry = kept.get(id)
      return entry && now() - entry.at >= BESIDE_READ_MS ? entry.tokens : []
    })
    const confirmBeside = [...new Set(read)].slice(-BESIDE_CONFIRM_MAX)
    return confirmBeside.length > 0 ? { confirmBeside } : {}
  }
  const told = (about: readonly string[], error: unknown): void => {
    const failure = failureOf(error)
    const token = failure?.code === 'proposalBeside' ? failure.params?.confirm : undefined
    if (typeof token !== 'string') {
      return
    }
    for (const id of about) {
      const before = kept.get(id)?.tokens.filter((other) => other !== token) ?? []
      kept.delete(id)
      kept.set(id, { tokens: [...before, token].slice(-BESIDE_CONFIRM_MAX), at: now() })
    }
    for (const id of [...kept.keys()].slice(0, Math.max(0, kept.size - KEPT_MAX))) {
      kept.delete(id)
    }
  }
  return {
    fields,
    told,
    sayYes: async (about, send) => {
      try {
        return await send(fields(about))
      } catch (error) {
        told(about, error)
        throw error
      }
    }
  }
}
