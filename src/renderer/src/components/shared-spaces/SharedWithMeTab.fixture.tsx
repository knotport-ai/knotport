import { defineFixture } from '../../component-fixtures/component-fixture'
import ArtifactsPage from '@/components/artifacts/ArtifactsPage'
import { FAKE_API, SPACES, fakeApi, id } from './shared-spaces-fixture-data'

const STORE = {
  knotportProfileAuthStatus: {
    activeProfileId: 'fixture',
    configured: true,
    state: 'connected' as const,
    persistence: 'memory-only' as const
  }
}

const APPROVAL_API = fakeApi({
  listBotOutputs: async () => [
    {
      proposalId: id(701),
      spaceId: SPACES[0].spaceId,
      spaceTitle: SPACES[0].title,
      botId: 'bot_build',
      botName: 'Build assistant',
      name: 'Reconnect check.md',
      sizeBytes: 6_400,
      mediaType: 'text/markdown',
      note: 'Sleep and wake results',
      createdAt: new Date().toISOString(),
      state: 'pending',
      error: null,
      revision: null
    }
  ]
})

function Page({ api = FAKE_API }: { api?: typeof FAKE_API }): React.JSX.Element {
  return (
    <div style={{ height: 820 }} className="flex bg-background">
      <ArtifactsPage
        initialTab="shared"
        listResources={async () => []}
        discoverResources={async () => []}
        sharedSpacesApi={api}
      />
    </div>
  )
}

export const spaceOverview = defineFixture({ width: 1280, store: STORE, render: () => <Page /> })

export const botOutputApproval = defineFixture({
  width: 1280,
  store: STORE,
  render: () => <Page api={APPROVAL_API} />
})
