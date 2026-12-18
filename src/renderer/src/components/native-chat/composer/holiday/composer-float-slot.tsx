import { createContext, useCallback, useMemo, useState, type ReactNode } from 'react'

// A chat can float one pill in the sky above its composer card: the "1 decision needed" pill. The
// band mounts a zero-height slot on the card's top edge; whatever owns the pill's data (the
// transcript) portals the pill into it, so the pill adds no height under the transcript.

export type ComposerFloatSlot = {
  /** The slot on the card's top edge, or null while no docked composer shows one. */
  element: HTMLElement | null
  /** A band hands over its slot; the returned release gives it back when the band goes. */
  attach: (element: HTMLElement) => () => void
}

export const ComposerFloatSlotContext = createContext<ComposerFloatSlot | null>(null)

/** Shared by a chat's transcript and its composer, so the transcript can float a pill on the card. */
export function ComposerFloatSlotProvider({
  children
}: {
  children: ReactNode
}): React.JSX.Element {
  const [element, setElement] = useState<HTMLElement | null>(null)
  const attach = useCallback((next: HTMLElement) => {
    setElement(next)
    return () => setElement((current) => (current === next ? null : current))
  }, [])
  const value = useMemo(() => ({ element, attach }), [element, attach])
  return <ComposerFloatSlotContext value={value}>{children}</ComposerFloatSlotContext>
}
