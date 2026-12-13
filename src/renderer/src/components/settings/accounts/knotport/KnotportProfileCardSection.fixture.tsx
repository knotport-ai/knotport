import { defineFixture } from '../../../../component-fixtures/component-fixture'
import {
  FixturePeople,
  fixtureContacts,
  readySnapshot
} from '../../../../component-fixtures/fixture-people'
import { MyProfileCardDialog } from '../../../knotport-profiles/MyProfileCardDialog'
import { AccountIdSchema } from '../../../../../../shared/conversations/people'
import {
  normalizeLocalProfileCard,
  type LocalAgentMarkdownScanResult,
  type LocalProfileCard
} from '../../../../../../shared/knotport-profiles/local-profile-card'
import { KnotportProfileCardSection } from './KnotportProfileCardSection'

const FIXTURE_SCAN_RESULT: LocalAgentMarkdownScanResult = {
  scannedAt: 1700000000000,
  sources: [
    {
      id: 'src-soul',
      fileName: 'SOUL.md',
      displayPath: '~/.knotport/bots/atlas/SOUL.md',
      category: 'identity',
      byteSize: 1240,
      modifiedAt: 1700000000000,
      excerpt:
        'AI systems researcher building local-first multi-agent tools and calm collaborative software.',
      extracted: {
        displayName: 'Sam York',
        headline: 'AI Systems Researcher · Building Knotport & Multi-Agent Tools',
        bio: 'Exploring multi-agent workflows, P2P privacy, and high-craft desktop developer tools.',
        focusAreas: ['Multi-Agent Systems', 'P2P Privacy', 'Research', 'Design Craft'],
        workingStyle: [
          'Prefers concise, direct communication',
          'Cares deeply about desktop UI craft and fast iteration'
        ],
        facts: []
      }
    },
    {
      id: 'src-claude',
      fileName: 'CLAUDE.md',
      displayPath: '~/.claude/CLAUDE.md',
      category: 'instructions',
      byteSize: 820,
      modifiedAt: 1699995000000,
      excerpt: 'Keep interfaces calm, fast, and focused on clarity.',
      extracted: {
        focusAreas: ['Design Systems', 'Desktop Craft'],
        workingStyle: ['Keep interfaces calm and focused'],
        facts: []
      }
    },
    {
      id: 'src-memory',
      fileName: 'MEMORY.md',
      displayPath: '~/.agents/memory/MEMORY.md',
      category: 'memory',
      byteSize: 640,
      modifiedAt: 1699990000000,
      excerpt: 'Values keyboard-first ergonomics and thoughtful visual polish.',
      extracted: {
        focusAreas: ['Keyboard UX'],
        workingStyle: ['Values keyboard-first ergonomics'],
        facts: []
      }
    }
  ]
}

const FIXTURE_SAVED_CARD: LocalProfileCard = normalizeLocalProfileCard({
  displayName: 'Sam York',
  headline: 'AI Systems Researcher · Building Knotport & Multi-Agent Tools',
  bio: 'Researching multi-agent systems and local-first software with a focus on P2P privacy and thoughtful desktop craft.',
  focusAreas: ['Knotport & Kordi platform', 'Common Ground matching', 'AI agent memory'],
  workingStyle: [
    'Prefers concise, direct communication',
    'Ships small, visually verified prototypes'
  ],
  workingOnGroups: [
    {
      id: 'knotport-kordi',
      label: 'Knotport & Kordi platform',
      category: 'working_on',
      colorToken: 'cyan',
      firstSeen: '2026-10-26',
      lastSeen: '2026-12-09',
      notes: [
        {
          text: 'Unified People DMs, Groups, and Bots into one desktop workspace with Private Mode P2P relay.',
          sourceFile: 'MEMORY.md',
          date: '2026-12-09'
        },
        {
          text: 'Designed UCP artifact publishing and network discovery so personal nodes can trade directly.',
          sourceFile: 'SOUL.md',
          date: '2026-11-18'
        }
      ]
    },
    {
      id: 'common-ground',
      label: 'Common Ground matching',
      category: 'working_on',
      colorToken: 'amber',
      firstSeen: '2026-10-26',
      lastSeen: '2026-11-09',
      notes: [
        {
          text: 'Build profiles directly from scanned local agent .md files instead of a separate physical card step.',
          sourceFile: 'MEMORY.md',
          date: '2026-11-09'
        }
      ]
    }
  ],
  cardDesign: 'research',
  cardIcon: null,
  builtBy: 'agent',
  sources: [
    {
      id: 'src-soul',
      fileName: 'SOUL.md',
      displayPath: '~/.knotport/bots/atlas/SOUL.md',
      category: 'identity'
    },
    {
      id: 'src-claude',
      fileName: 'CLAUDE.md',
      displayPath: '~/.claude/CLAUDE.md',
      category: 'instructions'
    },
    {
      id: 'src-memory',
      fileName: 'MEMORY.md',
      displayPath: '~/.agents/memory/MEMORY.md',
      category: 'memory'
    }
  ]
})

const FIXTURE_STORE = {
  knotportProfileAuthStatus: {
    activeProfileId: 'fixture',
    configured: true,
    state: 'connected' as const,
    persistence: 'encrypted' as const,
    cloud: {
      cloudProfileId: 'cp-1',
      userId: 'acct_fixture_self',
      email: 'shu@knotport.com',
      displayName: 'Sam York',
      linkedAt: 1
    }
  },
  savedKnotportAccounts: [
    {
      userId: 'acct_fixture_self',
      cloudProfileId: 'cp-1',
      email: 'shu@knotport.com',
      displayName: 'Sam York',
      knotportId: 'samyork',
      avatar: { source: 'generated' as const, style: 'glass' as const, seed: 'acct_fixture_self' },
      lastActiveAt: 200,
      isActive: true
    }
  ]
}

function setupProfileCardApis(): void {
  Reflect.set(window.api, 'profileCard', {
    scanLocalAgentMarkdown: async () => FIXTURE_SCAN_RESULT,
    buildWithAgent: async () => ({
      card: FIXTURE_SAVED_CARD,
      builtBy: 'agent' as const,
      agentLabel: 'claude'
    }),
    getLocalProfileCard: async () => FIXTURE_SAVED_CARD,
    saveLocalProfileCard: async (args: Partial<LocalProfileCard>) =>
      normalizeLocalProfileCard({ ...FIXTURE_SAVED_CARD, ...args }),
    clearLocalProfileCard: async () => undefined
  })
  Reflect.set(window.api, 'people', {
    accountProfile: async () => ({
      ok: true,
      value: {
        accountId: AccountIdSchema.parse('acct_fixture_self'),
        knotportId: 'samyork',
        accountNumber: '204817736',
        knotportIdChangeAvailableAt: null,
        displayName: 'Sam York',
        primaryEmail: 'shu@knotport.com',
        primaryEmailVerified: true,
        about: FIXTURE_SAVED_CARD.bio,
        website: 'https://knotport.dev',
        location: 'San Francisco, CA',
        timeZone: 'America/Los_Angeles',
        avatar: { source: 'generated', style: 'glass', seed: 'acct_fixture_self' }
      }
    }),
    updateAccountProfile: async () => ({ ok: true, value: {} })
  })
}

export const scannedAndImported = defineFixture({
  width: 760,
  store: FIXTURE_STORE,
  setup: setupProfileCardApis,
  render: () => (
    <FixturePeople snapshot={readySnapshot(fixtureContacts(2))}>
      <div className="settings-view-shell bg-background p-6 text-foreground">
        <KnotportProfileCardSection />
      </div>
    </FixturePeople>
  )
})

export const myCardDialog = defineFixture({
  width: 520,
  store: FIXTURE_STORE,
  setup: setupProfileCardApis,
  render: () => (
    <FixturePeople snapshot={readySnapshot(fixtureContacts(2))}>
      <div className="min-h-[620px] bg-background p-6 text-foreground">
        <MyProfileCardDialog
          open
          onOpenChange={() => undefined}
          onEditProfile={() => undefined}
          onOpenProfileCardSettings={() => undefined}
        />
      </div>
    </FixturePeople>
  )
})
