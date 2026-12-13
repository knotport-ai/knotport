import { useMemo, useState } from 'react'
import { Inbox, UserPlus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { SidebarSectionHeader } from '@/components/sidebar/SidebarSectionHeader'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { useAnimatedCollapseOpen } from '@/hooks/useAnimatedCollapseOpen'
import { useNow } from '@/lib/window-activity/use-now'
import { useAppStore } from '@/store'
import { PEOPLE_GROUP_KEY } from '../../../../shared/sidebar-list/sections/group-keys'
import { BotSidebarVirtualRows } from '../bots/BotSidebarVirtualRows'
import { usePreloadConversationPages } from '../conversations/conversation-page-preload'
import { AddPersonPanel } from './AddPersonPanel'
import { nearbyWaitingCount } from './nearby/nearby-view-model'
import { useNearby } from './nearby/use-nearby'
import { ContactDetailsCard } from './ContactDetailsPopover'
import { PeopleDevicePendingReviewNotice } from './PeopleDevicePendingReviewNotice'
import { PeopleEmptyCard } from './PeopleEmptyCard'
import { PeopleUnreachableLine } from './PeopleUnreachableLine'
import { PeopleRequestsPanel } from './PeopleRequestsPanel'
import { PersonRowMenu } from './PersonRowMenu'
import { PersonSidebarRow } from './PersonSidebarRow'
import {
  preserveContactOrder,
  type ContactRequestView,
  type PeopleSnapshot,
  type PersonId
} from './people-view-model'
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

const NO_REQUESTS: readonly ContactRequestView[] = []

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
  const nearby = useNearby(ready?.accountId ?? null)
  const incoming = ready?.incoming ?? NO_REQUESTS
  const waiting = incoming.length + nearbyWaitingCount(nearby?.view ?? null)
  const collapseLabel = collapsed
    ? t('people.section.expand', 'Expand People')
    : t('people.section.collapse', 'Collapse People')
  const addLabel = t('people.add.title', 'Add a person')
  const requestsLabel =
    waiting > 0
      ? t('people.requests.waiting', 'Requests, {{count}} waiting', { count: waiting })
      : t('people.requests.title', 'Requests')
  const openChange = (which: Exclude<Opened, null>) => (open: boolean) => {
    setOpened(open ? which : null)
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
      <SidebarSectionHeader
        title={t('people.section.title', 'People')}
        sectionId={PEOPLE_GROUP_KEY}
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
        summary={
          collapsed && waiting > 0 ? (
            <span className="pointer-events-none shrink-0 text-3xs font-medium text-muted-foreground tabular-nums">
              {t('people.requests.waitingShort', '{{count}} waiting', { count: waiting })}
            </span>
          ) : null
        }
        actions={
          collapsed ? null : (
            <>
              <HeaderPopover
                label={requestsLabel}
                open={opened === 'requests'}
                onOpenChange={openChange('requests')}
                icon={
                  <span className="inline-flex items-center gap-1 pr-0.5">
                    <Inbox className="size-3 shrink-0" />
                    {waiting > 0 ? (
                      <span
                        data-people-requests-count=""
                        className="text-[11px] leading-none font-semibold tabular-nums"
                      >
                        {waiting}
                      </span>
                    ) : null}
                  </span>
                }
                wide={waiting > 0}
                focusPanel
              >
                <PeopleRequestsPanel
                  people={people}
                  incoming={incoming}
                  outgoing={ready?.outgoing ?? NO_REQUESTS}
                  nearby={nearby}
                  onClose={() => setOpened(null)}
                />
              </HeaderPopover>
              <HeaderPopover
                label={addLabel}
                open={opened === 'add'}
                onOpenChange={openChange('add')}
                icon={<UserPlus className="size-3" />}
              >
                <AddPersonPanel people={people} nearby={nearby} onClose={() => setOpened(null)} />
              </HeaderPopover>
            </>
          )
        }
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
          className="bot-sidebar-scrollbar relative flex min-h-0 flex-col overflow-hidden overflow-y-auto overscroll-y-contain [overflow-anchor:none] px-1.5 pb-1 in-[[data-sidebar-people-pane]]:flex-1"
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

/** A header icon button that opens its panel, labelled by tooltip. */
function HeaderPopover({
  label,
  icon,
  wide = false,
  focusPanel = false,
  open,
  onOpenChange,
  children
}: {
  label: string
  icon: React.ReactNode
  /** Room for a count beside the icon. */
  wide?: boolean
  /** Opening focuses the panel, not its first control (a Reject button, say). */
  focusPanel?: boolean
  open: boolean
  onOpenChange: (open: boolean) => void
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <Tooltip>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size={wide ? 'xs-compact' : 'icon-xs'}
              className="shrink-0"
              aria-label={label}
            >
              {icon}
            </Button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent side="bottom" sideOffset={6}>
          {label}
        </TooltipContent>
      </Tooltip>
      <PopoverContent
        side="right"
        align="start"
        sideOffset={8}
        className="w-80"
        tabIndex={-1}
        onOpenAutoFocus={
          focusPanel
            ? (event) => {
                event.preventDefault()
                if (event.currentTarget instanceof HTMLElement) {
                  event.currentTarget.focus()
                }
              }
            : undefined
        }
      >
        {children}
      </PopoverContent>
    </Popover>
  )
}
