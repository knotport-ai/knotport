// Which invite window is open. One store for the whole app, so a link the system hands over, a menu and a
// link in a chat all open the same window.
import { useSyncExternalStore } from 'react'
import type { ConversationId } from '../../../../shared/conversations/chat-view'
import { onInviteSessionChange } from './invite-session'

export type InviteDialogView =
  /** A null invite asks for a link or code first. `saved`: it waits on this computer until it is used. */
  | { kind: 'join'; invite: string | null; saved: boolean }
  | { kind: 'personal' }
  | { kind: 'group'; conversationId: ConversationId }

/** A new key starts the window over, also for the same invite. */
export type InviteDialogRequest = { view: InviteDialogView; key: number }

let active: InviteDialogRequest | null = null
let opened = 0
const listeners = new Set<() => void>()

function emit(next: InviteDialogRequest | null): void {
  active = next
  for (const listener of listeners) {
    listener()
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function open(view: InviteDialogView): void {
  opened += 1
  emit({ view, key: opened })
}

// Links, notes and waiting people belong to the account that was signed in. An invite someone else made does
// not: its window stays and reads it again for the next account.
onInviteSessionChange((previous) => {
  if (previous && active && active.view.kind !== 'join') {
    emit(null)
  }
})

export function openJoinInvite(invite: string | null = null): void {
  open({ kind: 'join', invite, saved: false })
}

export function openSavedInvite(invite: string): void {
  open({ kind: 'join', invite, saved: true })
}

export function openPersonalInvites(): void {
  open({ kind: 'personal' })
}

export function openGroupInvites(conversationId: ConversationId): void {
  open({ kind: 'group', conversationId })
}

export function closeInviteDialog(): void {
  emit(null)
}

export function getInviteDialogRequest(): InviteDialogRequest | null {
  return active
}

export function useInviteDialogRequest(): InviteDialogRequest | null {
  return useSyncExternalStore(subscribe, getInviteDialogRequest)
}
