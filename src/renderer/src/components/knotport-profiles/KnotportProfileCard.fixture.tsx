import { defineFixture } from '../../component-fixtures/component-fixture'
import type { ProfileTopicGroup } from '../../../../shared/knotport-profiles/local-profile-card'
import { KnotportProfileCard } from './KnotportProfileCard'

const SAMPLE_GROUPS: ProfileTopicGroup[] = [
  {
    id: 'knotport-platform',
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
      },
      {
        text: 'Keep desktop typography compact with clean borderless topic pills across Light and Dark modes.',
        sourceFile: 'AGENTS.md',
        date: '2026-10-26'
      },
      {
        text: 'Built quiet editorial dossier surfaces highlighting real active work instead of decorative chrome.',
        sourceFile: 'CLAUDE.md',
        date: '2026-12-01'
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
        text: 'Build profiles directly from scanned local agent .md files with strict Kordi-style filtering.',
        sourceFile: 'MEMORY.md',
        date: '2026-11-09'
      }
    ]
  },
  {
    id: 'agent-memory',
    label: 'AI agent memory',
    category: 'interests',
    colorToken: 'violet',
    firstSeen: '2026-10-26',
    lastSeen: '2026-10-26',
    notes: [
      {
        text: 'Per-conversation scoped memory directories injected automatically before Bot turns run.',
        sourceFile: 'MEMORY.md',
        date: '2026-10-26'
      }
    ]
  }
]

export const editorialDossier = defineFixture({
  width: 580,
  render: () => (
    <div className="bg-background p-6 text-foreground">
      <div className="overflow-hidden rounded-2xl border border-border bg-card">
        <KnotportProfileCard
          displayName="Sam York"
          publicHandle="827610215"
          avatar={{ source: 'generated', style: 'glass', seed: 'fixture-shu' }}
          workingOnGroups={SAMPLE_GROUPS}
          sources={[
            {
              id: 's1',
              fileName: 'MEMORY.md',
              displayPath: '~/.agents/MEMORY.md',
              category: 'memory'
            },
            {
              id: 's2',
              fileName: 'SOUL.md',
              displayPath: '~/.knotport/SOUL.md',
              category: 'identity'
            }
          ]}
          builtBy="agent"
        />
      </div>
    </div>
  )
})
