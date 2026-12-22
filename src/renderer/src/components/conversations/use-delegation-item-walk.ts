// The open delegation and the section it opened from, which the item's arrows step through as a bot
// item's do. A section keeps its order while open; what left the chat meanwhile is skipped.
import { useState } from 'react'
import type { BotItemWalkState } from '../bots/items/use-bot-item-walk'

const nothing = (): void => undefined

export type DelegationItemWalk = BotItemWalkState & {
  openFrom: (id: string, section: readonly string[]) => void
}

export function useDelegationItemWalk(present: {
  has: (id: string) => boolean
}): DelegationItemWalk {
  const [open, setOpen] = useState<{ id: string; section: readonly string[] } | null>(null)
  const uid = open?.id ?? null
  const section = open?.section.filter((id) => present.has(id)) ?? []
  const at = uid === null ? -1 : section.indexOf(uid)
  const next = (direction: 1 | -1): string | undefined =>
    at < 0 ? undefined : section[at + direction]
  const openFrom = (id: string, from: readonly string[]): void => setOpen({ id, section: from })
  return {
    uid,
    place: at < 0 ? null : { index: at + 1, total: section.length },
    pending: false,
    failed: false,
    canStep: (direction) => next(direction) !== undefined,
    open: (id) => openFrom(id, [id]),
    openFrom,
    step: (direction) => {
      const id = next(direction)
      if (id !== undefined) {
        openFrom(id, open?.section ?? [id])
      }
    },
    retry: nothing,
    markGone: nothing,
    close: () => {
      setOpen(null)
      return null
    }
  }
}
