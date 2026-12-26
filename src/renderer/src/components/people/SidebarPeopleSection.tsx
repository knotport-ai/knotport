import { NoticeSlot } from '@/components/ui/notice-slot'
import { useMemo, useState } from 'react'
import { UserPlus } from '@/components/icons/motion-line-icons'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/EmptyState'
import { Skeleton } from '@/components/ui/Skeleton'
import { DuotoneWifiOff } from '@/components/icons/duotone-icons'
import { SignedOutAccountGuide } from '@/components/knotport-profiles/signed-out/SignedOutAccountGuide'
import { SidebarPageHeader } from '@/components/sidebar/pages/SidebarPageHeader'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { useNow } from '@/lib/window-activity/use-now'
import { useAppStore } from '@/store'
import { PEOPLE_GROUP_KEY } from '../../../../shared/sidebar-list/sections/group-keys'
import { keepClickedRowWhole } from '../bots/reveal-bot-sidebar-row'
import { BotSidebarVirtualRows } from '../bots/BotSidebarVirtualRows'
import { usePreloadConversationPages } from '../conversations/conversation-page-preload'
import { PeopleSectionHeader } from './PeopleSectionHeader'
import { ContactDetailsCard } from './ContactDetailsPopover'
import { PeopleDevicePendingReviewNotice } from './PeopleDevicePendingReviewNotice'
import { PeopleEmptyCard } from './PeopleEmptyCard'
import { PeopleUnreachableLine } from './PeopleUnreachableLine'
import { PersonRowMenu } from './PersonRowMenu'
import { PersonSidebarRow } from './PersonSidebarRow'
import { preserveContactOrder, type PeopleSnapshot, type PersonId } from './people-view-model'
import { sortContactsWithPins } from '@/components/sidebar/sidebar-pin-sorting'
import { usePeople, type People } from './use-people'

/** The sidebar's People page: people you added through the sync service, or a prompt to sign in. */
export function SidebarPeopleSection(): React.JSX.Element {
  const people = usePeople()
  if (people.snapshot.kind === 'off') {
    return <SignedOutPeopleSection />
  }
  return <PeopleSection people={people} snapshot={people.snapshot} />
}

function SignedOutPeopleSection(): React.JSX.Element {
  const t = useTranslate()
  const reconnectRequired = useAppStore(
    (s) => s.knotportProfileAuthStatus?.state === 'reconnect-required'
  )
  const canSignIn = useAppStore(
    (s) => s.knotportProfileAuthStatus?.configured === true && !s.knotportProfileSignInProgress
  )
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <SidebarPageHeader summary={null}>
        {/* Adding a person needs an account, so the button signs in first, in place. */}
        <Button
          type="button"
          variant="ghost"
          size="page-action"
          disabled={!canSignIn}
          onClick={() => void useAppStore.getState().connectCurrentKnotportProfile()}
          aria-label={
            reconnectRequired
              ? t('people.add.reconnectRequired', 'Sign in again to add a person')
              : t('people.add.signInRequired', 'Sign in to add a person')
          }
        >
          <UserPlus aria-hidden />
        </Button>
      </SidebarPageHeader>
      <SignedOutAccountGuide
        variant="secondary-pill"
        className="px-3.5 py-1.5"
        message={
          reconnectRequired
            ? t('people.section.reconnectPrompt', 'Session expired — sign in again')
            : t('people.section.signInPrompt', 'Sign in to add people and chat 1:1')
        }
      />
    </div>
  )
}

type Opened = 'add' | 'requests' | null

function PeopleSection({
  people,
  snapshot
}: {
  people: People
  snapshot: Exclude<PeopleSnapshot, { kind: 'off' }>
}): React.JSX.Element {
  const t = useTranslate()
  const locale = useIntlLocale()
  const [opened, setOpened] = useState<Opened>(null)
  const [detailsContactId, setDetailsContactId] = useState<PersonId | null>(null)
  const [frozenOrderIds, setFrozenOrderIds] = useState<readonly PersonId[] | null>(null)
  const ready = snapshot.kind === 'ready' ? snapshot : null
  usePreloadConversationPages(ready !== null)
  const activePerson = useAppStore((s) =>
    s.activeView === 'contact-chat' && s.activeContactChat?.accountId === ready?.accountId
      ? s.activeContactChat?.personId
      : undefined
  )
  const now = useNow(60_000)
  const pinnedContactIds = useAppStore((s) => s.pinnedContactIds)
  const sortedContacts = useMemo(
    () => (ready ? sortContactsWithPins(ready.contacts, locale, pinnedContactIds) : []),
    [ready, locale, pinnedContactIds]
  )
  // Keep row order stable while a Contact Details popover is open so remark edits never jump its anchor.
  const contacts = useMemo(
    () => preserveContactOrder(sortedContacts, detailsContactId ? frozenOrderIds : null),
    [detailsContactId, frozenOrderIds, sortedContacts]
  )
  const openContactDetails = (contactId: PersonId): void => {
    setFrozenOrderIds(contacts.map((contact) => contact.id))
    setDetailsContactId(contactId)
  }
  const closeContactDetails = (): void => {
    setDetailsContactId(null)
    setFrozenOrderIds(null)
  }
  const openChange = (which: Exclude<Opened, null>) => (open: boolean) => {
    setOpened((current) => (open ? which : current === which ? null : current))
    if (which === 'requests' && open) {
      people.actions.refresh()
    }
    // A request still sending, or one that failed, stays for when the panel opens again.
    const step = people.activity.addPerson.step
    if (which === 'add' && !open && step !== 'sending' && step !== 'send-failed') {
      people.actions.resetAddPerson()
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PeopleSectionHeader
        people={people}
        opened={opened}
        onRequestsChange={openChange('requests')}
        onAddChange={openChange('add')}
      />
      <div
        data-bot-sidebar-list={PEOPLE_GROUP_KEY}
        onClick={keepClickedRowWhole}
        className="bot-sidebar-scrollbar relative isolate flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-y-contain pb-2 pl-1 [overflow-anchor:none]"
      >
        <NoticeSlot open={snapshot.connection === 'disconnected'} className="shrink-0">
          <PeopleUnreachableLine loading={snapshot.kind === 'loading'} />
        </NoticeSlot>
        {snapshot.devicePendingReview && (!ready || contacts.length === 0) ? (
          <PeopleDevicePendingReviewNotice />
        ) : !ready ? (
          snapshot.connection === 'disconnected' ? (
            <div className="px-2.5 py-2">
              <EmptyState
                size="card"
                kind="failed"
                picture={<DuotoneWifiOff size={22} />}
                title={t('emptyState.people.unreachable', 'Couldn’t reach Knotport')}
                primaryAction={{
                  label: t('emptyState.retry', 'Try again'),
                  retry: true,
                  onClick: () => people.actions.refresh()
                }}
                surfaceVar="var(--worktree-sidebar)"
              />
            </div>
          ) : (
            <div
              className="flex flex-col gap-1 px-2.5 py-1"
              role="status"
              aria-busy="true"
              aria-label={t('emptyState.people.loading', 'Loading people')}
            >
              {[
                { id: 'c1', width: 68 },
                { id: 'c2', width: 54 },
                { id: 'c3', width: 76 },
                { id: 'c4', width: 60 },
                { id: 'c5', width: 72 },
                { id: 'c6', width: 48 }
              ].map((row) => (
                <div key={row.id} className="flex items-center gap-2.5 rounded-lg px-2 py-2">
                  <Skeleton shape="pill" className="size-7 shrink-0" />
                  <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                    <Skeleton className="h-3" style={{ width: `${row.width}%` }} />
                    <Skeleton className="h-2.5 w-2/5" />
                  </div>
                </div>
              ))}
            </div>
          )
        ) : contacts.length === 0 ? (
          <PeopleEmptyCard onAdd={() => setOpened('add')} />
        ) : (
          <BotSidebarVirtualRows
            entries={contacts}
            draggingId={null}
            revealId={detailsContactId ?? undefined}
            renderEntry={(contact) => (
              <PersonSidebarRow
                contact={contact}
                accountId={ready.accountId}
                now={now}
                isActive={activePerson === contact.id}
                onOpen={() => {
                  if (ready) {
                    useAppStore
                      .getState()
                      .openContactChat({ accountId: ready.accountId, personId: contact.id })
                  }
                }}
                menuItems={
                  ready ? (
                    <PersonRowMenu
                      people={people}
                      contact={contact}
                      accountId={ready.accountId}
                      onOpenDetails={() => openContactDetails(contact.id)}
                    />
                  ) : null
                }
                detailsOpen={detailsContactId === contact.id}
                onDetailsOpenChange={(open) => {
                  if (open) {
                    openContactDetails(contact.id)
                  } else if (detailsContactId === contact.id) {
                    closeContactDetails()
                  }
                }}
                detailsContent={
                  ready ? (
                    <ContactDetailsCard
                      people={people}
                      contact={contact}
                      now={now}
                      onClose={closeContactDetails}
                      onOpenChat={() => {
                        useAppStore
                          .getState()
                          .openContactChat({ accountId: ready.accountId, personId: contact.id })
                      }}
                    />
                  ) : null
                }
              />
            )}
          />
        )}
      </div>
    </div>
  )
}
