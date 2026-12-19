import { useSyncExternalStore } from 'react'

export type PhonePairingPopoverTab = 'pair' | 'paired'

type PhonePairingPopoverState = {
  open: boolean
  tab: PhonePairingPopoverTab
  /** Bumped on every programmatic open so an already-open popover still switches to the requested tab. */
  request: number
}

let state: PhonePairingPopoverState = { open: false, tab: 'pair', request: 0 }
const listeners = new Set<() => void>()

function publish(next: PhonePairingPopoverState): void {
  state = next
  for (const listener of listeners) {
    listener()
  }
}

export function getPhonePairingPopoverState(): PhonePairingPopoverState {
  return state
}

export function isPhonePairingPopoverOpen(): boolean {
  return state.open
}

/** Cmd-J, the pairing toast and the unpaired-device notice all land here, never on a page. */
export function openPhonePairingPopover(tab: PhonePairingPopoverTab = 'pair'): void {
  publish({ open: true, tab, request: state.request + 1 })
}

export function setPhonePairingPopoverOpen(open: boolean): void {
  if (state.open === open) {
    return
  }
  // The rail button opens on Pair; a requested tab only lasts for the visit that asked for it.
  publish({ open, tab: open ? state.tab : 'pair', request: state.request })
}

export function setPhonePairingPopoverTab(tab: PhonePairingPopoverTab): void {
  if (state.tab === tab) {
    return
  }
  publish({ ...state, tab })
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function usePhonePairingPopoverState(): PhonePairingPopoverState {
  return useSyncExternalStore(subscribe, getPhonePairingPopoverState, getPhonePairingPopoverState)
}

export function usePhonePairingPopoverOpen(): boolean {
  return useSyncExternalStore(subscribe, isPhonePairingPopoverOpen, isPhonePairingPopoverOpen)
}
