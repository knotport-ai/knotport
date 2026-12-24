import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode
} from 'react'
import './composer-float-slot.css'

// The transcript portals its Needs you pill into the line above the composer card.
// The line takes space only when the pill is visible and yields to open composer menus.

export type ComposerFloatSlot = {
  /** The slot on the card's top edge, or null while no docked composer shows one. */
  element: HTMLElement | null
  /** A card hands over its slot; the returned release gives it back when the card goes. */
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

/** Stable: a portaled composer menu claims the space over the card while it is open. */
export const ComposerMenuClaimContext = createContext<(() => () => void) | null>(null)
const ComposerMenuOpenContext = createContext(false)

/** Counts the column's open portaled menus, so the floating pill can yield to them. */
export function ComposerMenuPresence({ children }: { children: ReactNode }): React.JSX.Element {
  const [open, setOpen] = useState(0)
  const claim = useCallback(() => {
    setOpen((count) => count + 1)
    return () => setOpen((count) => count - 1)
  }, [])
  return (
    <ComposerMenuClaimContext value={claim}>
      <ComposerMenuOpenContext value={open > 0}>{children}</ComposerMenuOpenContext>
    </ComposerMenuClaimContext>
  )
}

/** The line above the card that holds the chat's floating pill. */
export function ComposerFloatLine(): React.JSX.Element {
  const attach = useContext(ComposerFloatSlotContext)?.attach
  const menuOpen = useContext(ComposerMenuOpenContext)
  const slot = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => (slot.current && attach ? attach(slot.current) : undefined), [attach])
  return (
    <div className="composer-float-line" data-composer-float-line="">
      <div
        ref={slot}
        className="composer-float-slot"
        data-composer-float-slot=""
        data-native-chat-dock-content=""
        data-composer-float-yield={menuOpen ? '' : undefined}
      />
    </div>
  )
}

// The menu inside may render nothing, so the slot itself says whether it holds one. A :has() that looked for any child
// would make the browser check every element inserted anywhere in the window.
function trackPopoverFilled(slot: HTMLElement | null): (() => void) | undefined {
  if (!slot) {
    return undefined
  }
  const sync = (): void => {
    slot.toggleAttribute('data-composer-popover-filled', slot.childElementCount > 0)
  }
  sync()
  const observer = new MutationObserver(sync)
  observer.observe(slot, { childList: true })
  return () => observer.disconnect()
}

/** Holds an in-flow composer menu between the float line and the card; the line yields while it is open. */
export function ComposerPopoverSlot({ children }: { children: ReactNode }): React.JSX.Element {
  return (
    <div ref={trackPopoverFilled} data-composer-popover-slot="">
      {children}
    </div>
  )
}
