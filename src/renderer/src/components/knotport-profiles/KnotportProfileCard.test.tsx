// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type { ProfileTopicGroup } from '../../../../shared/knotport-profiles/local-profile-card'
import { KnotportProfileCard } from './KnotportProfileCard'

const LONG_PRIVATE_FILENAME = 'system-reminder-linked-sessions-now-rippling-cat.md'

const SAMPLE_GROUPS: ProfileTopicGroup[] = [
  {
    id: 'kordi',
    label: 'Knotport desktop platform',
    category: 'working_on',
    colorToken: 'cyan',
    firstSeen: '2026-10-26',
    lastSeen: '2026-12-09',
    notes: [
      {
        text: 'Unified People DMs, Groups, and Bots into one desktop workspace with Private Mode P2P relay.',
        sourceFile: LONG_PRIVATE_FILENAME,
        date: '2026-12-09'
      },
      {
        text: 'Designed UCP artifact publishing and network discovery so personal nodes can trade directly.',
        sourceFile: 'SOUL.md',
        date: '2026-11-18'
      },
      {
        text: 'Keep desktop typography compact with clean borderless topic pills.',
        sourceFile: 'AGENTS.md',
        date: '2026-10-26'
      },
      {
        text: 'Fourth note hidden behind the Show more toggle by default.',
        sourceFile: 'CLAUDE.md',
        date: '2026-12-01'
      }
    ]
  },
  {
    id: 'memory',
    label: 'AI agent memory',
    category: 'interests',
    colorToken: 'violet',
    firstSeen: '2026-10-26',
    lastSeen: '2026-11-09',
    notes: [
      {
        text: 'Designing portable memory systems and context protocols for personal agents.',
        sourceFile: 'MEMORY.md',
        date: '2026-11-09'
      }
    ]
  },
  {
    id: 'help-1',
    label: 'Product interface design',
    category: 'can_help',
    colorToken: 'emerald',
    notes: []
  },
  {
    id: 'past-1',
    label: 'Distributed KV storage',
    category: 'earlier',
    colorToken: 'amber',
    notes: []
  }
]

afterEach(() => {
  cleanup()
})

describe('KnotportProfileCard (Tags-Only Public View & Owner-Private Evidence)', () => {
  it('defaults to public tags-only mode: renders ONLY identity and clean topic pills with ZERO raw evidence notes or .md filenames', () => {
    const { container } = render(
      <KnotportProfileCard
        displayName="Sam York"
        publicHandle="827610215"
        headline="AI Systems Researcher"
        workingOnGroups={SAMPLE_GROUPS}
        sources={[
          {
            id: 's1',
            fileName: 'MEMORY.md',
            displayPath: '~/.agents/MEMORY.md',
            category: 'memory'
          }
        ]}
        builtBy="agent"
        agentLabel="Antigravity"
      />
    )

    expect(
      container
        .querySelector('[data-editorial-profile-dossier]')
        ?.getAttribute('data-profile-visibility')
    ).toBe('public')
    expect(screen.getByText('Sam York')).toBeTruthy()
    expect(screen.getByText('@827610215')).toBeTruthy()
    expect(screen.getByText('AI Systems Researcher')).toBeTruthy()

    // Categorized borderless topic pills only.
    expect(screen.getByText('Working on')).toBeTruthy()
    expect(screen.getByText('Knotport desktop platform')).toBeTruthy()
    expect(screen.getByText('Interests')).toBeTruthy()
    expect(screen.getByText('AI agent memory')).toBeTruthy()
    expect(screen.getByText('Can help')).toBeTruthy()
    expect(screen.getByText('Product interface design')).toBeTruthy()

    // Owner-only earlier timeline, raw evidence notes, .md filenames, and Show more toggles must NOT appear.
    expect(screen.queryByText('Distributed KV storage')).toBeNull()
    expect(
      screen.queryByText(
        'Unified People DMs, Groups, and Bots into one desktop workspace with Private Mode P2P relay.'
      )
    ).toBeNull()
    expect(screen.queryByText(LONG_PRIVATE_FILENAME)).toBeNull()
    expect(screen.queryByText('MEMORY.md')).toBeNull()
    expect(screen.queryByText('SOUL.md')).toBeNull()
    expect(screen.queryByText(/Show .* more note/i)).toBeNull()
    expect(screen.queryByText(/synced from/i)).toBeNull()
    expect(container.querySelector('[data-working-on-group]')).toBeNull()
    expect(container.querySelector('[data-note-source-file]')).toBeNull()
  })

  it('shows owner-private source notes only when expanded in owner-private mode, with non-crushing stacked layout for long filenames', () => {
    const { container } = render(
      <KnotportProfileCard
        displayName="Sam York"
        publicHandle="827610215"
        workingOnGroups={SAMPLE_GROUPS}
        sources={[
          {
            id: 's1',
            fileName: 'MEMORY.md',
            displayPath: '~/.agents/MEMORY.md',
            category: 'memory'
          }
        ]}
        builtBy="agent"
        agentLabel="Antigravity"
        showPrivateEvidence
      />
    )

    expect(
      container
        .querySelector('[data-editorial-profile-dossier]')
        ?.getAttribute('data-profile-visibility')
    ).toBe('owner-private')
    expect(
      screen.getByText(
        'Only your topic tags are visible to others. Source notes stay private on this device.'
      )
    ).toBeTruthy()
    expect(screen.getByText('Built with Antigravity')).toBeTruthy()

    // Private source notes stay collapsed by default.
    expect(container.querySelector('[data-working-on-group]')).toBeNull()

    const toggle = container.querySelector<HTMLButtonElement>('[data-toggle-private-evidence]')!
    fireEvent.click(toggle)

    expect(container.querySelectorAll('[data-working-on-group]')).toHaveLength(2)

    // Verify non-crushing stacked layout: note text gets full width (w-full) inside a vertical flex-col row,
    // and the 51-char filename sits underneath truncated with title instead of shrink-0 beside the text.
    const firstNoteRow = container.querySelector('[data-working-on-note]')!
    expect(firstNoteRow.className).toContain('flex-col')
    const noteText = firstNoteRow.querySelector('[data-note-text]')!
    expect(noteText.className).toContain('w-full')
    expect(noteText.className).toContain('min-w-0')

    const sourceBadge = firstNoteRow.querySelector('[data-note-source-file]')!
    expect(sourceBadge.textContent).toBe(LONG_PRIVATE_FILENAME)
    expect(sourceBadge.getAttribute('title')).toBe(LONG_PRIVATE_FILENAME)
    expect(sourceBadge.className).toContain('truncate')
    expect(sourceBadge.className).not.toContain('shrink-0')

    // Filtering works inside the owner-private evidence drawer.
    const memoryPill = container.querySelector<HTMLButtonElement>('[data-now-topic-pill="memory"]')!
    fireEvent.click(memoryPill)
    expect(container.querySelectorAll('[data-working-on-group]')).toHaveLength(1)
    expect(container.querySelector('[data-working-on-group="memory"]')).not.toBeNull()
    fireEvent.click(memoryPill)
    expect(container.querySelectorAll('[data-working-on-group]')).toHaveLength(2)

    // Show more notes toggle reveals note #4 inside owner-private view.
    fireEvent.click(screen.getByRole('button', { name: 'Show 1 more note' }))
    expect(
      screen.getByText('Fourth note hidden behind the Show more toggle by default.')
    ).toBeTruthy()
  })

  it('shows syncing status while rebuilding from local .md files', () => {
    render(<KnotportProfileCard displayName="Sam York" isBuilding />)
    expect(screen.getByText('Syncing from local .md files…')).toBeTruthy()
  })
})
