import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import { isOpenNearbyStatus } from '../../../../shared/conversations/nearby-people'
import { NearbyLanePanel } from './nearby/NearbyLanePanel'
import { NearbySection } from './nearby/NearbySection'
import { laneForPerson, type NearbyRowView } from './nearby/nearby-view-model'
import type { Nearby } from './nearby/use-nearby'
import { openJoinInvite } from '../invites/invite-dialog-store'
import { invitesOffered } from '../invites/invites-offered'
import { AddPersonSearch } from './AddPersonSearch'
import type { ContactView, PersonId, PersonView } from './people-view-model'
import type { People } from './use-people'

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
  const t = useTranslate()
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
      <AddPersonSearch
        people={people}
        autoFocus={returnTo === undefined}
        onInvite={
          invitesOffered()
            ? (invite) => {
                onClose?.()
                openJoinInvite(invite)
              }
            : undefined
        }
      />
      {invitesOffered() ? (
        <Button
          type="button"
          variant="link-muted"
          size="inlineText"
          className="mt-2"
          onClick={() => {
            onClose?.()
            openJoinInvite()
          }}
        >
          {t('invites.join.haveOne', 'Have an invite link or code?')}
        </Button>
      ) : null}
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
