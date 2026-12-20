// @vitest-environment happy-dom
import { useState } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ConfirmationDialogProvider } from '@/components/dismiss/confirmation/confirmation-dialog'
import { TooltipProvider } from '@/components/ui/tooltip'
import {
  AccountIdSchema,
  type ContactProfileDetails
} from '../../../../shared/conversations/people'
import { ContactDetailsCard } from './ContactDetailsPopover'
import { PersonRowMenu } from './PersonRowMenu'
import { PersonSidebarRow } from './PersonSidebarRow'
import { PeopleSourceContext, type PeopleSource } from './people-source'
import {
  preserveContactOrder,
  sortContacts,
  type ContactView,
  type PeopleSnapshot,
  type PersonId
} from './people-view-model'
import { usePeople } from './use-people'

const ACCOUNT_ID = AccountIdSchema.parse('acct_self')
const CONTACT_ID = AccountIdSchema.parse('acct_ufish')

const BASE_CONTACT: ContactView = {
  id: CONTACT_ID,
  name: 'C UFishAI',
  handle: '@243949855',
  face: { kind: 'generated', seed: 'seed-ufish' },
  presence: { kind: 'online' },
  connectedAt: Date.parse('2026-11-15T12:00:00Z'),
  agentsAllowed: true,
  cardAllowed: true
}

function createMockSource({
  initialContact = BASE_CONTACT,
  initialContacts,
  profileResponse
}: {
  initialContact?: ContactView
  initialContacts?: readonly ContactView[]
  profileResponse?: () => Promise<ContactProfileDetails>
} = {}): {
  source: PeopleSource
  setContactNoteSpy: ReturnType<typeof vi.fn>
  setSeeMyCardSpy: ReturnType<typeof vi.fn>
  getContactProfileSpy: ReturnType<typeof vi.fn>
  updateContact: (personId: PersonId, patch: Partial<ContactView>) => void
} {
  let snapshot: PeopleSnapshot = {
    kind: 'ready',
    connection: 'connected',
    accountId: ACCOUNT_ID,
    myHandle: '@owner',
    contacts: initialContacts ? [...initialContacts] : [initialContact],
    incoming: [],
    outgoing: []
  }
  const listeners = new Set<() => void>()
  const emit = (): void => listeners.forEach((listener) => listener())

  const updateContact = (personId: PersonId, patch: Partial<ContactView>): void => {
    if (snapshot.kind !== 'ready') {
      return
    }
    snapshot = {
      ...snapshot,
      contacts: snapshot.contacts.map((c) => (c.id === personId ? { ...c, ...patch } : c))
    }
    emit()
  }

  const setContactNoteSpy = vi.fn(
    async (personId: PersonId, input: { remark: string; note: string }) => {
      const remark = input.remark.trim()
      const note = input.note.trim()
      if (snapshot.kind === 'ready') {
        snapshot = {
          ...snapshot,
          contacts: snapshot.contacts.map((c) =>
            c.id === personId ? { ...c, remark: remark || null, note: note || null } : c
          )
        }
        emit()
      }
      return remark || note ? { remark, note, updatedAt: Date.now() } : null
    }
  )

  const setSeeMyCardSpy = vi.fn(async (personId: PersonId, on: boolean) => {
    if (snapshot.kind === 'ready') {
      snapshot = {
        ...snapshot,
        contacts: snapshot.contacts.map((c) => (c.id === personId ? { ...c, cardAllowed: on } : c))
      }
      emit()
    }
  })

  const getContactProfileSpy = vi.fn(
    profileResponse ??
      (async (): Promise<ContactProfileDetails> => ({
        accountId: CONTACT_ID,
        knotportId: '243949855',
        displayName: 'C UFishAI',
        avatar: { source: 'generated', seed: 'seed-ufish' },
        about: 'Building local-first AI tools.',
        location: 'Tokyo',
        timeZone: 'Asia/Tokyo',
        website: 'https://ufish.ai',
        isContact: true,
        isSelf: false,
        cardAccess: true,
        profileCard: {
          headline: 'AI Product Builder',
          bio: 'Exploring multi-agent workspaces and quiet software.',
          focusAreas: ['Multi-Agent', 'Design Systems'],
          workingStyle: ['Async demos over long docs'],
          workingOnGroups: [
            {
              id: 'multi-agent',
              label: 'Multi-Agent workspaces',
              category: 'working_on',
              colorToken: 'cyan',
              firstSeen: '2026-10-26',
              lastSeen: '2026-12-08',
              notes: [
                {
                  text: 'Shipping calm collaborative desktop workflows for engineering teams.',
                  sourceFile: 'MEMORY.md',
                  date: '2026-12-08'
                }
              ]
            },
            {
              id: 'design-systems',
              label: 'Design Systems',
              category: 'working_on',
              colorToken: 'amber',
              notes: [
                {
                  text: 'Refining borderless tinted pills and compact desktop typography.',
                  sourceFile: 'SOUL.md',
                  date: '2026-11-12'
                }
              ]
            }
          ],
          cardDesign: 'ocean',
          cardIcon: 'rocket',
          builtBy: 'agent'
        }
      }))
  )

  const source: PeopleSource = {
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    getSnapshot: () => snapshot,
    refresh: () => {},
    findPerson: async () => null,
    sendRequest: async () => 'requested',
    answerRequest: async () => {},
    setUseMyAgents: async () => {},
    setSeeMyCard: setSeeMyCardSpy,
    setContactNote: setContactNoteSpy,
    getContactProfile: getContactProfileSpy,
    removeContact: async () => {}
  }

  return { source, setContactNoteSpy, setSeeMyCardSpy, getContactProfileSpy, updateContact }
}

function Harness({ openInitially = false }: { openInitially?: boolean }): React.JSX.Element {
  const people = usePeople()
  const [detailsOpen, setDetailsOpen] = useState(openInitially)
  const contact = people.snapshot.kind === 'ready' ? people.snapshot.contacts[0]! : BASE_CONTACT

  return (
    <PersonSidebarRow
      contact={contact}
      now={Date.parse('2026-12-08T12:00:00Z')}
      onOpen={() => {}}
      detailsOpen={detailsOpen}
      onDetailsOpenChange={setDetailsOpen}
      menuItems={
        <PersonRowMenu
          people={people}
          contact={contact}
          accountId={ACCOUNT_ID}
          onOpenDetails={() => setDetailsOpen(true)}
        />
      }
      detailsContent={
        <ContactDetailsCard
          people={people}
          contact={contact}
          now={Date.parse('2026-12-08T12:00:00Z')}
          onClose={() => setDetailsOpen(false)}
          onOpenChat={() => {}}
        />
      }
    />
  )
}

function renderHarness(source: PeopleSource, openInitially = false): ReturnType<typeof render> {
  return render(
    <TooltipProvider>
      <ConfirmationDialogProvider>
        <PeopleSourceContext.Provider value={source}>
          <Harness openInitially={openInitially} />
        </PeopleSourceContext.Provider>
      </ConfirmationDialogProvider>
    </TooltipProvider>
  )
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('People compact context menu and Contact Details popup card', () => {
  it('opens a compact w-48 right-click menu with Contact details and opens the anchored popup', async () => {
    const { source } = createMockSource()
    renderHarness(source)

    const row = screen.getByRole('button', { name: /C UFishAI/ })
    fireEvent.contextMenu(row)

    const menu = await screen.findByRole('menu', { name: 'C UFishAI' })
    expect(menu.className).toContain('w-48')
    const detailsItem = screen.getByRole('menuitem', { name: 'Contact details…' })
    expect(detailsItem.className).toContain('py-1')
    expect(screen.getByRole('menuitem', { name: 'Copy Knotport ID' })).toBeTruthy()
    expect(screen.getByRole('menuitemcheckbox', { name: 'Use my agents' })).toBeTruthy()
    expect(screen.getByRole('menuitemcheckbox', { name: 'See my card' })).toBeTruthy()
    expect(screen.getByRole('menuitem', { name: 'Remove contact' })).toBeTruthy()

    fireEvent.click(detailsItem)
    await waitFor(() => {
      expect(document.querySelector(`[data-contact-details-card="${CONTACT_ID}"]`)).toBeTruthy()
    })
  })

  it('saves remark and private note and immediately updates the contact display name', async () => {
    const { source, setContactNoteSpy } = createMockSource()
    renderHarness(source, true)

    const remarkInput = screen.getByLabelText('Remark')
    const noteInput = screen.getByLabelText('Note')

    fireEvent.change(remarkInput, { target: { value: 'UFish Partner' } })
    fireEvent.change(noteInput, { target: { value: 'Met at demo day' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => {
      expect(setContactNoteSpy).toHaveBeenCalledWith(CONTACT_ID, {
        remark: 'UFish Partner',
        note: 'Met at demo day'
      })
    })
    await waitFor(() => {
      const handleRow = document.querySelector('[data-contact-header-handle-row]')
      expect(handleRow?.querySelector('[data-contact-account-name]')?.textContent).toBe('C UFishAI')
      expect(screen.getByRole('button', { name: /UFish Partner/ })).toBeTruthy()
    })
  })

  it('keeps the Remark clear button inside the input container without changing input layout', async () => {
    const { source } = createMockSource()
    renderHarness(source, true)

    const remarkField = document.querySelector<HTMLElement>('[data-contact-remark-field]')!
    const remarkInput = screen.getByLabelText<HTMLInputElement>('Remark')

    expect(remarkField.className).toContain('relative')
    expect(remarkField.className).not.toContain('flex')
    expect(remarkInput.className).toContain('pr-8')
    expect(screen.queryByRole('button', { name: 'Clear remark' })).toBeNull()

    remarkInput.focus()
    fireEvent.focus(remarkInput)
    fireEvent.change(remarkInput, { target: { value: 'A' } })

    const clearButton = screen.getByRole('button', { name: 'Clear remark' })
    expect(remarkField.contains(clearButton)).toBe(true)
    expect(clearButton.className).toContain('absolute')
    expect(remarkInput.className).toContain('pr-8')

    fireEvent.click(clearButton)
    expect(remarkInput.value).toBe('')
    expect(screen.queryByRole('button', { name: 'Clear remark' })).toBeNull()
    expect(document.activeElement).toBe(remarkInput)
  })

  it('keeps header and form row structure fixed when adding, saving, and clearing a remark', async () => {
    const { source } = createMockSource()
    renderHarness(source, true)

    const headerLines = document.querySelector<HTMLElement>('[data-contact-header-lines]')!
    const handleRow = document.querySelector<HTMLElement>('[data-contact-header-handle-row]')!
    const notesForm = document.querySelector<HTMLElement>('[data-contact-notes-form]')!
    const remarkHeader = document.querySelector<HTMLElement>('[data-contact-remark-header]')!
    const noteInput = screen.getByLabelText<HTMLTextAreaElement>('Note')

    const initialHeaderRowCount = headerLines.children.length
    const initialFormRowCount = notesForm.children.length
    expect(remarkHeader.className).toContain('h-5')
    expect(noteInput.className).toContain('h-20')
    expect(noteInput.className).toContain('resize-none')
    expect(handleRow.querySelector('[data-contact-account-name]')).toBeNull()

    const remarkInput = screen.getByLabelText<HTMLInputElement>('Remark')
    fireEvent.change(remarkInput, { target: { value: 'UFish Partner' } })

    const saveButton = screen.getByRole('button', { name: 'Save' })
    expect(remarkHeader.contains(saveButton)).toBe(true)
    expect(notesForm.children.length).toBe(initialFormRowCount)

    fireEvent.click(saveButton)
    await waitFor(() => {
      expect(handleRow.querySelector('[data-contact-account-name]')?.textContent).toBe('C UFishAI')
    })
    expect(headerLines.children.length).toBe(initialHeaderRowCount)
    expect(notesForm.children.length).toBe(initialFormRowCount)
    expect(remarkHeader.textContent).toContain('Saved')

    fireEvent.click(screen.getByRole('button', { name: 'Clear remark' }))
    await waitFor(() => {
      expect(handleRow.querySelector('[data-contact-account-name]')).toBeNull()
    })
    expect(headerLines.children.length).toBe(initialHeaderRowCount)
    expect(notesForm.children.length).toBe(initialFormRowCount)
  })

  it('never clobbers focused Remark or Note drafts on concurrent contact prop updates', async () => {
    const secondId = AccountIdSchema.parse('acct_bob')
    const secondContact: ContactView = {
      ...BASE_CONTACT,
      id: secondId,
      name: 'Bob',
      handle: '@111222333',
      remark: 'Existing Bob Alias',
      note: 'Existing Bob Note'
    }
    const { source, updateContact } = createMockSource({
      initialContacts: [BASE_CONTACT, secondContact]
    })

    function SwitchableCard(): React.JSX.Element {
      const people = usePeople()
      const [selectedId, setSelectedId] = useState<PersonId>(CONTACT_ID)
      const contacts = people.snapshot.kind === 'ready' ? people.snapshot.contacts : [BASE_CONTACT]
      const contact = contacts.find((c) => c.id === selectedId) ?? BASE_CONTACT
      return (
        <>
          <button type="button" onClick={() => setSelectedId(secondId)}>
            Switch contact
          </button>
          <ContactDetailsCard
            people={people}
            contact={contact}
            now={Date.parse('2026-12-08T12:00:00Z')}
            onClose={() => {}}
            onOpenChat={() => {}}
          />
        </>
      )
    }

    render(
      <TooltipProvider>
        <ConfirmationDialogProvider>
          <PeopleSourceContext.Provider value={source}>
            <SwitchableCard />
          </PeopleSourceContext.Provider>
        </ConfirmationDialogProvider>
      </TooltipProvider>
    )

    const remarkInput = screen.getByLabelText<HTMLInputElement>('Remark')
    const noteInput = screen.getByLabelText<HTMLTextAreaElement>('Note')

    remarkInput.focus()
    fireEvent.focus(remarkInput)
    fireEvent.change(remarkInput, { target: { value: 'Working alias' } })

    act(() => {
      updateContact(CONTACT_ID, {
        remark: 'Remote Poll Remark',
        note: 'Remote Poll Note'
      })
    })

    expect(remarkInput.value).toBe('Working alias')
    expect(noteInput.value).toBe('Remote Poll Note')

    fireEvent.blur(remarkInput)
    noteInput.focus()
    fireEvent.focus(noteInput)
    fireEvent.change(noteInput, { target: { value: 'Editing private note' } })

    act(() => {
      updateContact(CONTACT_ID, {
        remark: 'Updated Server Remark',
        note: 'Stale Server Note'
      })
    })

    expect(noteInput.value).toBe('Editing private note')
    expect(remarkInput.value).toBe('Updated Server Remark')

    fireEvent.click(screen.getByRole('button', { name: 'Switch contact' }))
    await waitFor(() => {
      expect(screen.getByLabelText<HTMLInputElement>('Remark').value).toBe('Existing Bob Alias')
      expect(screen.getByLabelText<HTMLTextAreaElement>('Note').value).toBe('Existing Bob Note')
    })
  })

  it('preserves contact row order while Contact Details is frozen and re-sorts after closing', () => {
    const bobId = AccountIdSchema.parse('acct_bob')
    const bobContact: ContactView = {
      ...BASE_CONTACT,
      id: bobId,
      name: 'Bob',
      handle: '@111222333'
    }
    const initialSorted = sortContacts([BASE_CONTACT, bobContact], 'en')
    expect(initialSorted.map((c) => c.id)).toEqual([bobId, CONTACT_ID])

    const frozenIds = initialSorted.map((c) => c.id)
    const afterRemarkSorted = sortContacts(
      [{ ...BASE_CONTACT, remark: 'Aardvark Partner' }, bobContact],
      'en'
    )
    expect(afterRemarkSorted.map((c) => c.id)).toEqual([CONTACT_ID, bobId])

    const whileOpen = preserveContactOrder(afterRemarkSorted, frozenIds)
    expect(whileOpen.map((c) => c.id)).toEqual([bobId, CONTACT_ID])
    expect(whileOpen[1]?.remark).toBe('Aardvark Partner')

    const afterClose = preserveContactOrder(afterRemarkSorted, null)
    expect(afterClose.map((c) => c.id)).toEqual([CONTACT_ID, bobId])
  })

  it('renders ContactDetailsProfileCardTab strictly tags-only with ZERO raw evidence notes or .md filenames', async () => {
    const { source, getContactProfileSpy } = createMockSource()
    renderHarness(source, true)

    fireEvent.click(screen.getByRole('tab', { name: 'Profile card' }))

    await waitFor(() => {
      expect(getContactProfileSpy).toHaveBeenCalledWith(CONTACT_ID)
      expect(document.querySelector('[data-contact-profile-card-view]')).toBeTruthy()
      expect(document.querySelector('[data-editorial-profile-dossier]')).toBeTruthy()
    })
    expect(
      document
        .querySelector('[data-editorial-profile-dossier]')
        ?.getAttribute('data-profile-visibility')
    ).toBe('public')
    expect(screen.getByText('AI Product Builder')).toBeTruthy()
    expect(screen.getByText('Exploring multi-agent workspaces and quiet software.')).toBeTruthy()
    expect(screen.getByText('Working on')).toBeTruthy()
    expect(screen.getByText('Multi-Agent workspaces')).toBeTruthy()
    expect(screen.getByText('Design Systems')).toBeTruthy()
    expect(screen.getByText('Async demos over long docs')).toBeTruthy()
    expect(screen.getByText('Tokyo')).toBeTruthy()

    // ZERO raw evidence notes and ZERO .md filenames on Contact Details Profile tab!
    expect(
      screen.queryByText('Shipping calm collaborative desktop workflows for engineering teams.')
    ).toBeNull()
    expect(screen.queryByText('MEMORY.md')).toBeNull()
    expect(screen.queryByText('SOUL.md')).toBeNull()
    expect(document.querySelector('[data-working-on-group]')).toBeNull()
    expect(document.querySelector('[data-note-source-file]')).toBeNull()
  })

  it('shows a quiet private notice when the contact does not share their Profile Card', async () => {
    const { source } = createMockSource({
      profileResponse: async () => ({
        accountId: CONTACT_ID,
        knotportId: '243949855',
        displayName: 'C UFishAI',
        avatar: { source: 'generated', seed: 'seed-ufish' },
        about: null,
        location: null,
        timeZone: null,
        website: null,
        isContact: true,
        isSelf: false,
        cardAccess: false,
        profileCard: null
      })
    })
    renderHarness(source, true)

    fireEvent.click(screen.getByRole('tab', { name: 'Profile card' }))

    await waitFor(() => {
      expect(document.querySelector('[data-contact-profile-private]')).toBeTruthy()
    })
    expect(screen.getByText('Profile card isn’t shared')).toBeTruthy()
    expect(screen.getByText('C UFishAI hasn’t shared their profile card with you.')).toBeTruthy()
    expect(document.querySelector('[data-knotport-profile-card]')).toBeNull()
  })

  it('shows a quiet empty state when cardAccess is allowed but no card details exist yet', async () => {
    const { source } = createMockSource({
      profileResponse: async () => ({
        accountId: CONTACT_ID,
        knotportId: '243949855',
        displayName: 'C UFishAI',
        avatar: { source: 'generated', seed: 'seed-ufish' },
        about: null,
        location: null,
        timeZone: null,
        website: null,
        isContact: true,
        isSelf: false,
        cardAccess: true,
        profileCard: null
      })
    })
    renderHarness(source, true)

    fireEvent.click(screen.getByRole('tab', { name: 'Profile card' }))

    await waitFor(() => {
      expect(document.querySelector('[data-contact-profile-empty]')).toBeTruthy()
    })
    expect(screen.getByText('No profile card yet')).toBeTruthy()
  })

  it('renders clean full-color avatars with zero corner dots and places the inline green dot beside online names', () => {
    const { source } = createMockSource({ initialContact: BASE_CONTACT })
    const { unmount } = renderHarness(source, true)

    const onlineHeader = document.querySelector<HTMLElement>('[data-contact-details-header]')!
    const onlineImgWrapper = onlineHeader.querySelector('img')!.parentElement!
    expect(onlineImgWrapper.className).not.toContain('grayscale')
    expect(onlineImgWrapper.className).not.toContain('opacity-')
    expect(onlineImgWrapper.style.maskImage).toBe('')
    const onlineDot = onlineHeader.querySelector<HTMLElement>('[data-person-online]')!
    expect(onlineDot).toBeTruthy()
    expect(onlineImgWrapper.contains(onlineDot)).toBe(false)
    expect(onlineHeader.querySelector('[data-contact-header-lines]')?.contains(onlineDot)).toBe(
      true
    )

    unmount()

    const offlineContact: ContactView = {
      ...BASE_CONTACT,
      presence: { kind: 'offline', lastSeenAt: Date.parse('2026-12-08T09:00:00Z') }
    }
    const { source: offlineSource } = createMockSource({ initialContact: offlineContact })
    renderHarness(offlineSource, true)

    const offlineHeader = document.querySelector<HTMLElement>('[data-contact-details-header]')!
    const offlineImgWrapper = offlineHeader.querySelector('img')!.parentElement!
    expect(offlineImgWrapper.className).not.toContain('grayscale')
    expect(offlineImgWrapper.className).not.toContain('opacity-')
    expect(offlineHeader.querySelector('[data-person-online]')).toBeNull()
    expect(offlineHeader.querySelector('[data-contact-header-meta-row]')?.textContent).toContain(
      'Offline · Last seen'
    )
  })
})
