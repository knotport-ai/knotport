// What the People section, its popovers and a person's page draw, whatever source fills it.
import type { ChatAttachmentPreview } from '../../../../shared/conversations/chat-attachment-preview'
import type { AccountId, ContactRequestId } from '../../../../shared/conversations/people'
import type {
  ConversationId,
  MessageDeliveryState
} from '../../../../shared/conversations/chat-view'

/** A person's account id on the sync service. */
export type PersonId = AccountId

export type PersonFace =
  /** Their own picture, which wins over a generated face. */
  | { kind: 'picture'; src: string }
  /** The opaque seed stored on their account: a rename keeps the face, two namesakes differ. */
  | { kind: 'generated'; seed: string }

export type PersonView = {
  id: PersonId
  name: string
  /** Their public Knotport ID, '@' included, when the service knows one. */
  handle: string | null
  face: PersonFace
}

export type Presence =
  | { kind: 'online' }
  | { kind: 'offline'; lastSeenAt: number | null }
  /** No presence heard yet, or the service is unreachable: nothing is claimed. */
  | { kind: 'unknown' }

export type ContactLastMessageView = {
  sender: 'me' | 'peer'
  text: string
  /** Set when `text` only labels attachments, so a row can label them in the current language. */
  attachments?: readonly ChatAttachmentPreview[]
  createdAt: number | null
  state: MessageDeliveryState
}

export type ContactView = PersonView & {
  presence: Presence
  description?: string | null
  /** Personal alias set locally by you for this contact. */
  remark?: string | null
  /** Private local note about this contact. */
  note?: string | null
  /** Epoch ms when you became contacts, when known. */
  connectedAt?: number | null
  /** Whether this person may use my agents. */
  agentsAllowed: boolean
  /** Whether this person may see my Profile Card (defaults to true). */
  cardAllowed?: boolean
  /** The one-to-one chat with them, once there is one. */
  conversation?: { id: ConversationId; unreadCount: number; mutedUntil?: string }
  lastMessage?: ContactLastMessageView | null
}

/** Primary display label for a contact: personal remark/alias when set, else their account name. */
export function contactDisplayName(contact: Pick<ContactView, 'name' | 'remark'>): string {
  const remark = contact.remark?.trim()
  return remark || contact.name
}

const KNOTPORT_ID_DIGITS = 9
const KNOTPORT_HANDLE = /^[A-Za-z0-9]{3,30}$/

/** A typed Knotport ID: nine digits (spaces and dashes allowed) or a chosen handle, with or
 *  without its '@'; null when it is neither. */
export function normalizeKnotportId(value: string): string | null {
  const trimmed = value.trim().replace(/^@/, '')
  if (!trimmed) {
    return null
  }
  if (!/[^\d\s-]/.test(trimmed)) {
    const digits = trimmed.replace(/\D/g, '')
    return digits.length === KNOTPORT_ID_DIGITS && !digits.startsWith('0') ? digits : null
  }
  return KNOTPORT_HANDLE.test(trimmed) && /[A-Za-z]/.test(trimmed) ? trimmed : null
}

/** The contacts by display name (remark when set, else account name), in the reader's language. */
export function sortContacts(
  contacts: readonly ContactView[],
  locale: string
): readonly ContactView[] {
  const collator = new Intl.Collator(locale, { sensitivity: 'base', numeric: true })
  return [...contacts].sort((left, right) =>
    collator.compare(contactDisplayName(left), contactDisplayName(right))
  )
}

/** Preserve existing contact row order while a row popover is open, appending newly added contacts. */
export function preserveContactOrder(
  sortedContacts: readonly ContactView[],
  frozenOrderIds: readonly PersonId[] | null
): readonly ContactView[] {
  if (!frozenOrderIds) {
    return sortedContacts
  }
  const byId = new Map(sortedContacts.map((contact) => [contact.id, contact]))
  const ordered: ContactView[] = []
  for (const id of frozenOrderIds) {
    const contact = byId.get(id)
    if (contact) {
      ordered.push(contact)
      byId.delete(id)
    }
  }
  for (const contact of byId.values()) {
    ordered.push(contact)
  }
  return ordered
}

export type ContactRequestView = {
  id: ContactRequestId
  direction: 'incoming' | 'outgoing'
  person: PersonView
  note: string | null
  sentAt: number
}

export type SyncConnection = 'connecting' | 'connected' | 'disconnected'

export type PeopleSnapshot =
  /** Signed out, or no sync service is configured: People is absent. */
  | { kind: 'off' }
  /** Signed in, before the first lists arrive. */
  | { kind: 'loading'; connection: SyncConnection; devicePendingReview?: boolean }
  | {
      kind: 'ready'
      connection: SyncConnection
      devicePendingReview?: boolean
      accountId: PersonId
      /** My own Knotport ID, for others to find me. */
      myHandle: string | null
      /** The viewer's own name, as other people see it. */
      myName?: string
      contacts: readonly ContactView[]
      incoming: readonly ContactRequestView[]
      outgoing: readonly ContactRequestView[]
    }

export type ReadyPeopleSnapshot = Extract<PeopleSnapshot, { kind: 'ready' }>

/** Someone a Knotport ID named, and how they stand to me. */
export type FoundPerson = {
  person: PersonView
  relation: 'none' | 'self' | 'contact' | 'requested'
}
