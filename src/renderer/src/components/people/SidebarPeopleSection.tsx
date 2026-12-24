import { useMemo, useState } from 'react'
import { UserPlus } from '@/components/icons/motion-line-icons'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { SidebarSectionHeader } from '@/components/sidebar/SidebarSectionHeader'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { useAnimatedCollapseOpen } from '@/hooks/useAnimatedCollapseOpen'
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

/** People you added through the sync service, above Groups. Always visible so the People pane
 *  never disappears while signed out; prompts sign-in when offline/signed out. */
export function SidebarPeopleSection(): React.JSX.Element {
  const people = usePeople()
  if (people.snapshot.kind === 'off') {
    return <SignedOutPeopleSection />
  }
  return <PeopleSection people={people} snapshot={people.snapshot} />
}

function SignedOutPeopleSection(): React.JSX.Element {
  const t = useTranslate()
  const collapsed = useAppStore((s) => s.collapsedGroups.has(PEOPLE_GROUP_KEY))
  const reconnectRequired = useAppStore(
    (s) => s.knotportProfileAuthStatus?.state === 'reconnect-required'
  )
  const { mounted: bodyMounted, expanded: bodyExpanded } = useAnimatedCollapseOpen(!collapsed, 150)
  const toggleCollapsedGroup = useAppStore((s) => s.toggleCollapsedGroup)
  const collapseLabel = collapsed
    ? t('people.section.expand', 'Expand People')
    : t('people.section.collapse', 'Collapse People')
  const addLabel = reconnectRequired
    ? t('people.add.reconnectRequired', 'Sign in again to add a person')
    : t('people.add.signInRequired', 'Sign in to add a person')
  const promptLabel = reconnectRequired
    ? t('people.section.reconnectPrompt', 'Session expired — sign in again')
    : t('people.section.signInPrompt', 'Sign in to add people and chat 1:1')

  const openSignInSettings = (): void => {
    const state = useAppStore.getState()
    state.openSettingsTarget({ pane: 'knotport-account', repoId: null })
    state.openSettingsPage()
  }

  return (
    <div
      className={cn(
        'flex min-h-10 shrink-0 flex-col',
        !collapsed &&
          'max-h-[30%] in-[[data-sidebar-people-pane]]:min-h-0 in-[[data-sidebar-people-pane]]:max-h-none in-[[data-sidebar-people-pane]]:flex-1'
      )}
    >
      <SidebarSectionHeader
        title={t('people.section.title', 'People')}
        sectionId={PEOPLE_GROUP_KEY}
        fold={{
          collapsed,
          label: collapseLabel,
          onToggle: () => toggleCollapsedGroup(PEOPLE_GROUP_KEY)
        }}
        actions={
          collapsed ? null : (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  aria-label={addLabel}
                  onClick={openSignInSettings}
                  className="shrink-0"
                >
                  <UserPlus className="size-3" />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="bottom" sideOffset={4}>
                {addLabel}
              </TooltipContent>
            </Tooltip>
          )
        }
      />
      {bodyMounted ? (
        <div
          className={cn(
            'grid transition-[grid-template-rows] duration-150 ease-out motion-reduce:transition-none',
            bodyExpanded ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'
          )}
        >
          <div className="overflow-hidden px-3 pb-2 pt-0.5">
            <button
              type="button"
              onClick={openSignInSettings}
              className="w-full cursor-pointer rounded-md px-1.5 py-1 text-left text-xs text-muted-foreground transition-colors hover:bg-accent/60 hover:text-foreground"
            >
              {promptLabel}
            </button>
          </div>
        </div>
      ) : null}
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
  const collapsed = useAppStore((s) => s.collapsedGroups.has(PEOPLE_GROUP_KEY))
  const { mounted: bodyMounted, expanded: bodyExpanded } = useAnimatedCollapseOpen(!collapsed, 150)
  const toggleCollapsedGroup = useAppStore((s) => s.toggleCollapsedGroup)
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
  const now = useNow(60_000, !collapsed)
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
  const collapseLabel = collapsed
    ? t('people.section.expand', 'Expand People')
    : t('people.section.collapse', 'Collapse People')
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
    <div
      className={cn(
        'flex min-h-10 shrink-0 flex-col',
        !collapsed &&
          'max-h-[30%] in-[[data-sidebar-people-pane]]:min-h-0 in-[[data-sidebar-people-pane]]:max-h-none in-[[data-sidebar-people-pane]]:flex-1'
      )}
    >
      <PeopleSectionHeader
        people={people}
        opened={opened}
        onRequestsChange={openChange('requests')}
        onAddChange={openChange('add')}
        fold={{
          collapsed,
          label: collapseLabel,
          onToggle: () => {
            if (collapsed) {
              people.actions.refresh()
            }
            toggleCollapsedGroup(PEOPLE_GROUP_KEY)
          }
        }}
      />
      <div
        className={cn(
          'grid min-h-0 transition-[grid-template-rows] duration-150 ease-out motion-reduce:transition-none',
          bodyExpanded
            ? 'grid-rows-[1fr] in-[[data-sidebar-people-pane]]:min-h-0 in-[[data-sidebar-people-pane]]:flex-1'
            : 'grid-rows-[0fr] pointer-events-none'
        )}
        inert={collapsed || undefined}
        aria-hidden={collapsed || undefined}
      >
        <div
          data-bot-sidebar-list={PEOPLE_GROUP_KEY}
          onClick={keepClickedRowWhole}
          className="bot-sidebar-scrollbar relative flex min-h-0 flex-col overflow-hidden overflow-y-auto overscroll-y-contain [overflow-anchor:none] py-1 pl-1 in-[[data-sidebar-people-pane]]:flex-1"
        >
          {!bodyMounted || snapshot.connection !== 'disconnected' ? null : (
            <PeopleUnreachableLine loading={snapshot.kind === 'loading'} />
          )}
          {bodyMounted && snapshot.devicePendingReview && (!ready || contacts.length === 0) ? (
            <PeopleDevicePendingReviewNotice />
          ) : !bodyMounted || !ready ? null : contacts.length === 0 ? (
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
    </div>
  )
}
