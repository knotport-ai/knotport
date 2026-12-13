import { useState } from 'react'
import { Loader2, Search } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import { isOpenNearbyStatus } from '../../../../shared/conversations/nearby-people'
import { NearbyLanePanel } from './nearby/NearbyLanePanel'
import { NearbySection } from './nearby/NearbySection'
import { laneForPerson, type NearbyRowView } from './nearby/nearby-view-model'
import type { Nearby } from './nearby/use-nearby'
import { PersonAvatar } from './PersonAvatar'
import type { ContactView, FoundPerson, PersonId, PersonView } from './people-view-model'
import type { AddPersonState, People } from './use-people'

const NOTE_LIMIT = 200
const NO_CONTACTS: readonly ContactView[] = []

/** Find someone by their Knotport ID, or below it someone on this network, then ask to connect. */
export function AddPersonPanel({
  people,
  nearby = null,
  onClose
}: {
  people: People
  /** Null where this client offers no Nearby. */
  nearby?: Nearby | null
  onClose?: () => void
}): React.JSX.Element {
  const [lane, setLane] = useState<{ person: PersonView; row?: NearbyRowView } | null>(null)
  // Undefined until a comparison closes; then the row to focus on the way back.
  const [returnTo, setReturnTo] = useState<PersonId | null | undefined>(undefined)
  if (nearby && lane) {
    const accountId = people.snapshot.kind === 'ready' ? people.snapshot.accountId : null
    return (
      <NearbyLanePanel
        nearby={nearby}
        person={lane.person}
        row={lane.row}
        onBack={() => {
          nearby.actions.abandonRequest(lane.person.id)
          setReturnTo(lane.person.id)
          setLane(null)
        }}
        onMessage={
          accountId
            ? () => {
                useAppStore.getState().openContactChat({ accountId, personId: lane.person.id })
                onClose?.()
              }
            : undefined
        }
      />
    )
  }
  return (
    <div className="p-3">
      <AddPersonSearch people={people} autoFocus={returnTo === undefined} />
      {nearby ? (
        <NearbySection
          nearby={nearby}
          contacts={people.snapshot.kind === 'ready' ? people.snapshot.contacts : NO_CONTACTS}
          devicePendingReview={
            people.snapshot.kind !== 'off' && people.snapshot.devicePendingReview
          }
          focusPerson={returnTo}
          onOpenLane={(row) => {
            const current = laneForPerson(nearby.view, row.person.id)
            if (!current || !isOpenNearbyStatus(current.status)) {
              void nearby.actions.request(row)
            }
            setLane({ person: row.person, row })
          }}
        />
      ) : null}
    </div>
  )
}

function AddPersonSearch({
  people,
  autoFocus
}: {
  people: People
  autoFocus: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const state = people.activity.addPerson
  const { find, send, resetAddPerson } = people.actions
  const [query, setQuery] = useState(state.step === 'typing' ? '' : state.query)
  const [note, setNote] = useState('')
  const searching = state.step === 'searching'
  const found = 'found' in state ? state.found : null
  const canSend =
    found?.relation === 'none' && state.step !== 'sent' && state.step !== 'now-contacts'
  const sending = state.step === 'sending'
  const error =
    state.step === 'not-found'
      ? t('people.add.notFound', 'No one has that Knotport ID.')
      : state.step === 'search-failed' || state.step === 'send-failed'
        ? state.message
        : null

  return (
    <div role="search" aria-label={t('people.add.title', 'Add a person')}>
      <p className="text-[13px] font-semibold">{t('people.add.title', 'Add a person')}</p>
      <p className="mt-0.5 text-xs leading-4 text-muted-foreground">
        {t('people.add.detail', 'Ask them for their Knotport ID, like @123456789.')}
      </p>
      <div className="relative mt-2.5">
        <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
        <Input
          autoFocus={autoFocus}
          value={query}
          placeholder={t('people.add.placeholder', 'Search by Knotport ID')}
          aria-label={t('people.add.idLabel', 'Knotport ID')}
          aria-invalid={state.step === 'search-failed' || state.step === 'not-found' || undefined}
          aria-busy={searching || undefined}
          variant="sidebarSearch"
          inset="leadingIcon"
          adornment="trailing"
          className="h-8"
          onChange={(event) => {
            setQuery(event.target.value)
            if (state.step !== 'sending') {
              resetAddPerson()
            }
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && query.trim() && !searching && !sending) {
              event.preventDefault()
              find(query)
            }
          }}
        />
        {searching ? (
          <Loader2 className="absolute top-1/2 right-2.5 size-3.5 -translate-y-1/2 animate-spin text-muted-foreground" />
        ) : null}
      </div>
      {found ? <FoundPersonRow found={found} state={state} t={t} /> : null}
      {canSend ? (
        <>
          <Textarea
            value={note}
            maxLength={NOTE_LIMIT}
            rows={2}
            placeholder={t('people.add.notePlaceholder', 'Add a note (optional)')}
            aria-label={t('people.add.noteLabel', 'Note')}
            className="mt-2 min-h-0 resize-none"
            disabled={sending}
            onChange={(event) => setNote(event.target.value)}
          />
          <div className="mt-2 flex justify-end">
            <Button type="button" size="xs" disabled={sending} onClick={() => send(note)}>
              {sending ? <Loader2 className="animate-spin" /> : null}
              {sending
                ? t('people.add.sending', 'Sending…')
                : state.step === 'send-failed'
                  ? t('people.add.retry', 'Try again')
                  : t('people.add.send', 'Send request')}
            </Button>
          </div>
        </>
      ) : null}
      <p
        aria-live="polite"
        className={error ? 'mt-2 text-xs leading-4 text-destructive' : 'sr-only'}
      >
        {error}
      </p>
    </div>
  )
}

function FoundPersonRow({
  found,
  state,
  t
}: {
  found: FoundPerson
  state: AddPersonState
  t: Translate
}): React.JSX.Element {
  const { person, relation } = found
  const status =
    state.step === 'sent'
      ? t('people.add.sent', 'Request sent')
      : state.step === 'now-contacts'
        ? t('people.add.nowContacts', 'You’re now contacts')
        : relation === 'self'
          ? t('people.add.self', 'That’s you')
          : relation === 'contact'
            ? t('people.add.contact', 'Already a contact')
            : relation === 'requested'
              ? t('people.add.pending', 'Pending')
              : null
  return (
    <div className="mt-2 flex min-w-0 items-center gap-2 rounded-md bg-accent/60 px-2 py-1.5">
      <PersonAvatar face={person.face} name={person.name} className="size-8 text-sm" />
      <div className="min-w-0 flex-1">
        <p className="truncate text-[13px] leading-4 font-medium">{person.name}</p>
        {person.handle ? (
          <p className="truncate text-xs leading-4 text-muted-foreground">{person.handle}</p>
        ) : null}
      </div>
      {status ? (
        <span className="shrink-0 text-xs text-muted-foreground" aria-live="polite">
          {status}
        </span>
      ) : null}
    </div>
  )
}
