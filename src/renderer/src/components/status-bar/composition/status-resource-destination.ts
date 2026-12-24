import { createContext, useContext, useLayoutEffect, useRef, type RefObject } from 'react'

export type StatusResourceId = 'resources' | 'ports' | 'hosts'

type StatusResourceSummary = {
  title: string
  count: string
  /** The count alone, for the control center's tile; left out while it is unknown. */
  brief?: string
  note?: string
  warning?: string
}

export type StatusResourceDestination = StatusResourceSummary & { open: () => void }

export const StatusResourceContext = createContext<{
  anchorRef: RefObject<HTMLButtonElement | null>
  register: (id: StatusResourceId, value: StatusResourceDestination | null) => void
  returnToChooser: (id: StatusResourceId) => void
} | null>(null)

export function useStatusResourceDestination(
  id: StatusResourceId,
  summary: StatusResourceSummary | null,
  open: () => void
) {
  const group = useContext(StatusResourceContext)
  const openRef = useRef(open)
  const closeReason = useRef<'escape' | 'outside' | null>(null)
  const { title, count, brief, note, warning } = summary ?? {}
  useLayoutEffect(() => {
    openRef.current = open
  }, [open])
  useLayoutEffect(() => {
    if (!group || title === undefined || count === undefined) {
      return
    }
    group.register(id, { title, count, brief, note, warning, open: () => openRef.current() })
    return () => group.register(id, null)
  }, [group, id, title, count, brief, note, warning])

  return {
    anchorRef: group?.anchorRef,
    onOpenAutoFocus: () => {
      closeReason.current = null
    },
    onEscapeKeyDown: () => {
      closeReason.current = 'escape'
    },
    onInteractOutside: () => {
      closeReason.current = 'outside'
    },
    onCloseAutoFocus: (event: Event) => {
      if (!group) {
        return
      }
      event.preventDefault()
      if (closeReason.current === 'escape') {
        group.returnToChooser(id)
      } else if (closeReason.current !== 'outside') {
        group.anchorRef.current?.focus()
      }
    }
  }
}
