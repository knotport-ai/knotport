// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FixturePeople, fixtureContacts, readySnapshot } from '@/component-fixtures/fixture-people'
import { MyProfileCardDialog } from '@/components/knotport-profiles/MyProfileCardDialog'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store'
import type {
  BuildProfileCardWithAgentOptions,
  BuildProfileCardWithAgentResult,
  LocalAgentMarkdownScanResult,
  LocalProfileCard,
  SaveLocalProfileCardArgs
} from '../../../../../../shared/knotport-profiles/local-profile-card'
import { normalizeLocalProfileCard } from '../../../../../../shared/knotport-profiles/local-profile-card'
import { KnotportProfileCardSection } from './KnotportProfileCardSection'

const SAMPLE_SCAN: LocalAgentMarkdownScanResult = {
  scannedAt: 1700000000000,
  sources: [
    {
      id: 'src-soul',
      fileName: 'SOUL.md',
      displayPath: '~/.knotport/bots/default/SOUL.md',
      category: 'identity',
      byteSize: 512,
      modifiedAt: 1700000000000,
      excerpt: 'AI systems researcher focused on multi-agent IDE workflows.',
      extracted: {
        displayName: 'Ada Moss',
        headline: 'AI Systems Researcher · Multi-Agent Tools',
        bio: 'Building local-first multi-agent developer tools.',
        focusAreas: ['Multi-Agent Systems', 'Design Craft'],
        workingStyle: ['Prefers concise async updates'],
        facts: []
      }
    },
    {
      id: 'src-memory',
      fileName: 'MEMORY.md',
      displayPath: '~/.agents/MEMORY.md',
      category: 'memory',
      byteSize: 384,
      modifiedAt: 1699999000000,
      excerpt: 'Unified People DMs and Bots.',
      extracted: {
        focusAreas: ['Desktop Craft'],
        workingStyle: ['Cares deeply about desktop UI craft'],
        facts: []
      }
    }
  ]
}

const SAMPLE_BUILT_CARD = normalizeLocalProfileCard({
  displayName: 'Ada Moss',
  headline: 'AI Systems Researcher · Multi-Agent Tools',
  bio: 'Exploring local-first multi-agent systems and calm desktop software.',
  focusAreas: ['Knotport desktop platform', 'AI agent memory'],
  workingStyle: ['Prefers concise, direct communication'],
  workingOnGroups: [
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
          sourceFile: 'system-reminder-linked-sessions-now-rippling-cat.md',
          date: '2026-12-09'
        },
        {
          text: 'Designed UCP artifact publishing so personal nodes can trade directly.',
          sourceFile: 'SOUL.md',
          date: '2026-11-18'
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
          text: 'Designing portable memory systems for personal agents.',
          sourceFile: 'MEMORY.md',
          date: '2026-11-09'
        }
      ]
    },
    {
      id: 'help',
      label: 'Product interface design',
      category: 'can_help',
      colorToken: 'emerald',
      notes: []
    }
  ],
  builtBy: 'agent',
  agentLabel: 'Antigravity',
  sources: SAMPLE_SCAN.sources.map((s) => ({
    id: s.id,
    fileName: s.fileName,
    displayPath: s.displayPath,
    category: s.category
  }))
})

let storedCard: LocalProfileCard | null = null
const scanLocalAgentMarkdown = vi.fn<() => Promise<LocalAgentMarkdownScanResult>>()
const buildWithAgent =
  vi.fn<
    (
      selectedSourceIds: string[],
      options?: BuildProfileCardWithAgentOptions
    ) => Promise<BuildProfileCardWithAgentResult>
  >()
const getLocalProfileCard = vi.fn<() => Promise<LocalProfileCard | null>>()
const saveLocalProfileCard = vi.fn<(args: SaveLocalProfileCardArgs) => Promise<LocalProfileCard>>()
const clearLocalProfileCard = vi.fn<() => Promise<void>>()
const updateAccountProfile = vi.fn()

beforeEach(() => {
  storedCard = null
  scanLocalAgentMarkdown.mockReset().mockResolvedValue(SAMPLE_SCAN)
  buildWithAgent.mockReset().mockImplementation(async () => {
    storedCard = SAMPLE_BUILT_CARD
    return {
      card: storedCard,
      builtBy: 'agent',
      agentLabel: 'Antigravity'
    }
  })
  getLocalProfileCard.mockReset().mockImplementation(async () => storedCard)
  saveLocalProfileCard.mockReset().mockImplementation(async (args) => {
    storedCard = normalizeLocalProfileCard(args)
    return storedCard
  })
  clearLocalProfileCard.mockReset().mockImplementation(async () => {
    storedCard = null
  })
  updateAccountProfile.mockReset().mockResolvedValue({ ok: true, value: {} })

  Reflect.set(window, 'api', {
    profileCard: {
      scanLocalAgentMarkdown,
      buildWithAgent,
      getLocalProfileCard,
      saveLocalProfileCard,
      clearLocalProfileCard
    },
    people: {
      accountProfile: async () => ({ ok: false, error: { code: 'unavailable', message: '' } }),
      updateAccountProfile
    }
  })

  useAppStore.setState({
    knotportProfileAuthStatus: {
      activeProfileId: 'local-default',
      configured: true,
      state: 'connected',
      persistence: 'encrypted',
      cloud: {
        self: {
          knotportId: 'adamoss',
          avatar: { source: 'generated', style: 'glass', seed: 'seed-ada' }
        },
        cloudProfileId: 'cp-1',
        userId: 'u1',
        email: 'ada@knotport.com',
        displayName: 'Ada Moss',
        linkedAt: 100
      }
    }
  })
})

afterEach(() => {
  cleanup()
})

describe('KnotportProfileCardSection and MyProfileCardDialog (Tags-Only Public Privacy)', () => {
  it('renders flat in Settings without box-inside-box or duplicate identity header, syncs tags-only to cloud, and reveals private evidence only on expand', async () => {
    const { container } = render(
      <FixturePeople snapshot={readySnapshot(fixtureContacts(2))}>
        <TooltipProvider>
          <KnotportProfileCardSection />
        </TooltipProvider>
      </FixturePeople>
    )

    // Flat preview (no inner bordered box) and no duplicated @adamoss identity header.
    expect(container.querySelector('[data-profile-card-framed="false"]')).not.toBeNull()
    expect(screen.queryByText('@adamoss')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Sync from .md' }))

    await waitFor(() => {
      expect(scanLocalAgentMarkdown).toHaveBeenCalledTimes(1)
      expect(buildWithAgent).toHaveBeenCalledTimes(1)
      expect(screen.getByText('Knotport desktop platform')).toBeTruthy()
      expect(screen.getByText('AI agent memory')).toBeTruthy()
      expect(screen.getByText('Product interface design')).toBeTruthy()
      expect(screen.getByText('Built with Antigravity')).toBeTruthy()
    })

    // Cloud sync payload MUST strip all private notes and .md source filenames!
    expect(updateAccountProfile).toHaveBeenCalledTimes(1)
    const uploadedPayload = JSON.stringify(updateAccountProfile.mock.calls[0]?.[0])
    expect(uploadedPayload).toContain('Knotport desktop platform')
    expect(uploadedPayload).not.toContain('Unified People DMs, Groups, and Bots')
    expect(uploadedPayload).not.toContain('system-reminder-linked-sessions-now-rippling-cat.md')
    expect(uploadedPayload).not.toContain('MEMORY.md')
    expect(uploadedPayload).not.toContain('SOUL.md')

    // Private source notes stay collapsed by default until the owner expands them.
    expect(
      screen.queryByText(
        'Unified People DMs, Groups, and Bots into one desktop workspace with Private Mode P2P relay.'
      )
    ).toBeNull()

    fireEvent.click(container.querySelector('[data-toggle-private-evidence]')!)
    expect(
      screen.getByText(
        'Unified People DMs, Groups, and Bots into one desktop workspace with Private Mode P2P relay.'
      )
    ).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Reset imported details' }))

    await waitFor(() => {
      expect(clearLocalProfileCard).toHaveBeenCalledTimes(1)
      expect(screen.queryByText('Knotport desktop platform')).toBeNull()
    })
  })

  it('says a failed rescan with one way to scan again, and no empty-scan sentence under it', async () => {
    const noSources =
      'No local agent markdown files were found in ~/.claude, ~/.codex, ~/.gemini, ~/.agents, ~/.knotport, or your known workspaces.'
    scanLocalAgentMarkdown.mockResolvedValueOnce({ scannedAt: 1700000000000, sources: [] })
    render(
      <FixturePeople snapshot={readySnapshot(fixtureContacts(2))}>
        <TooltipProvider>
          <KnotportProfileCardSection />
        </TooltipProvider>
      </FixturePeople>
    )
    fireEvent.click(screen.getByRole('button', { name: 'Scan local agent files' }))
    await waitFor(() => expect(screen.getByText(noSources)).toBeTruthy())

    scanLocalAgentMarkdown.mockRejectedValueOnce(new Error('scan worker stopped'))
    fireEvent.click(screen.getByRole('button', { name: 'Rescan local files' }))
    await waitFor(() => expect(screen.getByText('Couldn’t load agent markdown files')).toBeTruthy())

    // A failed scan can't say none were found.
    const sentence = screen.queryByText(noSources)
    expect(sentence === null || sentence.closest('[hidden], [inert]') !== null).toBe(true)
    // Rescan keeps its place unseen, so Try again is the one way to scan again.
    const rescan = screen.getByRole('button', { name: 'Rescan local files' })
    expect(rescan.closest('.invisible')).not.toBeNull()
    expect(screen.getAllByRole('button', { name: 'Try again' })).toHaveLength(1)
  })

  it('holds Sync from .md while a failed first scan offers Try again, since Sync would scan too', async () => {
    scanLocalAgentMarkdown.mockRejectedValueOnce(new Error('scan worker stopped'))
    render(
      <FixturePeople snapshot={readySnapshot(fixtureContacts(2))}>
        <TooltipProvider>
          <KnotportProfileCardSection />
        </TooltipProvider>
      </FixturePeople>
    )
    fireEvent.click(screen.getByRole('button', { name: 'Scan local agent files' }))
    await waitFor(() => expect(screen.getByText('Couldn’t load agent markdown files')).toBeTruthy())

    const sync = screen.getByRole('button', { name: 'Sync from .md' })
    expect(sync).toHaveProperty('disabled', true)
    fireEvent.click(sync)
    expect(scanLocalAgentMarkdown).toHaveBeenCalledTimes(1)

    scanLocalAgentMarkdown.mockResolvedValueOnce(SAMPLE_SCAN)
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Sync selected .md' })).toHaveProperty(
        'disabled',
        false
      )
    )
  })

  it('surfaces an inline error and keeps existing card intact when AI synthesis fails across providers', async () => {
    storedCard = SAMPLE_BUILT_CARD
    buildWithAgent.mockResolvedValueOnce({
      card: storedCard,
      builtBy: 'failed',
      fallbackReason: 'Claude: usage limit reached · Antigravity: offline'
    })

    const { container } = render(
      <FixturePeople snapshot={readySnapshot(fixtureContacts(2))}>
        <TooltipProvider>
          <KnotportProfileCardSection />
        </TooltipProvider>
      </FixturePeople>
    )

    await waitFor(() => {
      expect(screen.getByText('Knotport desktop platform')).toBeTruthy()
    })

    fireEvent.click(screen.getByRole('button', { name: 'Sync from .md' }))

    await waitFor(() => {
      expect(container.querySelector('[data-profile-build-error]')).not.toBeNull()
      expect(screen.getByText('Claude: usage limit reached · Antigravity: offline')).toBeTruthy()
    })
    // Existing curated topics were NOT overwritten and cloud was NOT called with garbage.
    expect(screen.getByText('Knotport desktop platform')).toBeTruthy()
    expect(updateAccountProfile).not.toHaveBeenCalled()
  })

  it('renders MyProfileCardDialog strictly tags-only with ZERO raw evidence notes or .md source filenames', async () => {
    storedCard = SAMPLE_BUILT_CARD
    const onEditProfile = vi.fn()

    render(
      <FixturePeople snapshot={readySnapshot(fixtureContacts(2))}>
        <TooltipProvider>
          <MyProfileCardDialog open onOpenChange={() => undefined} onEditProfile={onEditProfile} />
        </TooltipProvider>
      </FixturePeople>
    )

    await waitFor(() => {
      expect(document.querySelector('[data-editorial-profile-dossier]')).not.toBeNull()
      expect(screen.getByText('Working on')).toBeTruthy()
      expect(screen.getByText('Knotport desktop platform')).toBeTruthy()
      expect(screen.getByText('Interests')).toBeTruthy()
      expect(screen.getByText('AI agent memory')).toBeTruthy()
      expect(screen.getByText('Can help')).toBeTruthy()
      expect(screen.getByText('Product interface design')).toBeTruthy()
    })

    // ZERO raw evidence notes, ZERO .md filenames, ZERO Show N more notes in My Card!
    expect(
      screen.queryByText(
        'Unified People DMs, Groups, and Bots into one desktop workspace with Private Mode P2P relay.'
      )
    ).toBeNull()
    expect(screen.queryByText('system-reminder-linked-sessions-now-rippling-cat.md')).toBeNull()
    expect(screen.queryByText('MEMORY.md')).toBeNull()
    expect(screen.queryByText('SOUL.md')).toBeNull()
    expect(screen.queryByText(/Show .* more note/i)).toBeNull()
    expect(document.querySelector('[data-working-on-group]')).toBeNull()
    expect(document.querySelector('[data-note-source-file]')).toBeNull()

    // Actions remain clean: Invite, Sync, Edit.
    expect(screen.getByRole('button', { name: 'Invite' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Sync' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }))
    expect(onEditProfile).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: 'Sync' }))
    await waitFor(() => {
      expect(scanLocalAgentMarkdown).toHaveBeenCalledTimes(1)
      expect(buildWithAgent).toHaveBeenCalledTimes(1)
    })
  })
})
