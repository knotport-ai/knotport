// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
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
        text: 'Keep project notes short and easy to scan.',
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

describe('KnotportProfileCard', () => {
  it('defaults to a public profile without private evidence', () => {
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

    expect(container.querySelectorAll('.profile-identity')).toHaveLength(1)
    expect(container.querySelector('[data-topic-color]')).toBeNull()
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

    expect(screen.getByText('Distributed KV storage')).toBeTruthy()
    // Private source notes stay collapsed by default.
    expect(container.querySelector('[data-working-on-group]')).toBeNull()

    const toggle = container.querySelector<HTMLButtonElement>('[data-toggle-private-evidence]')!
    fireEvent.click(toggle)

    expect(container.querySelectorAll('[data-working-on-group]')).toHaveLength(2)

    // Verify non-crushing stacked layout: note text gets full width (w-full) inside a vertical flex-col row,
    // and the 51-char filename sits underneath, free to shorten, instead of shrink-0 beside the text.
    const firstNoteRow = container.querySelector('[data-working-on-note]')!
    expect(firstNoteRow.className).toContain('flex-col')
    const noteText = firstNoteRow.querySelector('[data-note-text]')!
    expect(noteText.className).toContain('w-full')
    expect(noteText.className).toContain('min-w-0')

    const sourceBadge = firstNoteRow.querySelector('[data-note-source-file]')!
    expect(sourceBadge.textContent).toBe(LONG_PRIVATE_FILENAME)
    expect(sourceBadge.getAttribute('data-slot')).toBe('smart-truncate')
    expect(sourceBadge.className).toContain('max-w-[220px]')
    expect(sourceBadge.className).not.toContain('shrink-0')

    // Filtering works inside the owner-private evidence drawer.
    const memoryFilter = container.querySelector<HTMLButtonElement>(
      '[data-now-topic-pill="memory"]'
    )!
    fireEvent.click(memoryFilter)
    expect(container.querySelectorAll('[data-working-on-group]')).toHaveLength(1)
    expect(container.querySelector('[data-working-on-group="memory"]')).not.toBeNull()
    expect(memoryFilter.getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(memoryFilter)
    expect(container.querySelectorAll('[data-working-on-group]')).toHaveLength(2)
    fireEvent.click(memoryFilter)
    fireEvent.click(screen.getByRole('button', { name: 'Show all topics' }))
    expect(memoryFilter.getAttribute('aria-pressed')).toBe('false')
    expect(container.querySelectorAll('[data-working-on-group]')).toHaveLength(2)

    // Show more notes toggle reveals note #4 inside owner-private view.
    fireEvent.click(screen.getByRole('button', { name: 'Show 1 more note' }))
    expect(
      screen.getByText('Fourth note hidden behind the Show more toggle by default.')
    ).toBeTruthy()
  })

  it('keeps the two reading groups in order without repeating the contact identity', () => {
    const { container } = render(
      <KnotportProfileCard
        displayName="Lin Chen"
        showHeader={false}
        compact
        headline="Systems researcher"
        bio="I study network failures."
        focusAreas={['ai agent memory', 'Distributed KV storage', 'Tracing', 'tracing']}
        workingOnGroups={[
          ...SAMPLE_GROUPS,
          {
            id: 'request',
            label: 'Study participants',
            category: 'looking_for',
            colorToken: 'cyan',
            notes: []
          }
        ]}
        workingStyle={['Share a small example.']}
      />
    )
    expect(screen.queryByText('Lin Chen')).toBeNull()
    expect(screen.getByText('Systems researcher')).toBeTruthy()
    expect(screen.getByText('I study network failures.')).toBeTruthy()
    expect(screen.getAllByText(/agent memory/i)).toHaveLength(1)
    expect(screen.getAllByText(/tracing/i)).toHaveLength(1)
    expect(screen.queryByText('Distributed KV storage')).toBeNull()
    expect(screen.getByText('Study participants')).toBeTruthy()
    const columns = container.querySelectorAll('.profile-topic-index > div')
    expect(
      Array.from(columns, (column) =>
        Array.from(column.querySelectorAll('h3'), (heading) => heading.textContent)
      )
    ).toEqual([
      ['Working on', 'Collaboration style'],
      ['Interests', 'Can help', 'Looking for']
    ])
  })

  it('uses Now for focus alone and only offers sync when topics are empty and idle', () => {
    const onSyncNow = vi.fn()
    const props = { displayName: 'Lin Chen', onSyncNow }
    const { rerender } = render(<KnotportProfileCard {...props} focusAreas={['Tracing']} />)
    expect(screen.getByText('Now')).toBeTruthy()
    expect(document.querySelectorAll('.profile-topic-index > div')).toHaveLength(1)
    expect(screen.queryByRole('button', { name: 'Sync' })).toBeNull()
    rerender(<KnotportProfileCard {...props} isBuilding />)
    expect(screen.queryByRole('button', { name: 'Sync' })).toBeNull()
    rerender(<KnotportProfileCard {...props} />)
    fireEvent.click(screen.getByRole('button', { name: 'Sync' }))
    expect(onSyncNow).toHaveBeenCalledOnce()
  })

  it('formats the public footer and preserves unrecognized time zones', () => {
    const { rerender } = render(
      <KnotportProfileCard
        displayName="Lin Chen"
        timeZone="America/Los_Angeles"
        website="https://lin.example.org"
      />
    )
    expect(screen.getByTitle('America/Los_Angeles').textContent).not.toBe('America/Los_Angeles')
    expect(screen.getByText('lin.example.org')).toBeTruthy()
    rerender(<KnotportProfileCard displayName="Lin Chen" timeZone="Unknown/Region" />)
    expect(screen.getByText('Unknown/Region')).toBeTruthy()
  })

  it('shows syncing status while rebuilding from local .md files', () => {
    render(<KnotportProfileCard displayName="Sam York" isBuilding />)
    expect(screen.getByText('Syncing from local .md files…')).toBeTruthy()
  })
})
