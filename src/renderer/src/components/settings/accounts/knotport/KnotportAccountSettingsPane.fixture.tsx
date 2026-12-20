import { Toaster } from '@/components/ui/sonner'
import { installSharedBotHostCatalog } from '@/runtime/hosts/shared-bot-hosts/shared-bot-host-catalog'
import { stubBots } from '@/component-fixtures/fixture-bots'
import '@/app-shell/stage/stage.css'
import { AppWorkspaceShell } from '@/app-shell/AppWorkspaceShell'
import { useAppChromeLayout } from '@/app-shell/chrome/use-app-chrome-layout'
import { StageContext } from '@/app-shell/stage/stage-context'
import { useSpatialBudget } from '@/app-shell/stage/use-spatial-budget'
import { useFloatingWorkspacePanel } from '@/components/floating-terminal/workspace/use-floating-workspace-panel'
import { LinkRoutingPreferenceDialogProvider } from '@/components/link-actions/link-routing-preference-dialog'
import { useAppStore } from '@/store'
import { defineFixture } from '../../../../component-fixtures/component-fixture'
import {
  FixturePeople,
  fixtureContacts,
  readySnapshot
} from '../../../../component-fixtures/fixture-people'

import { ConfirmationDialogProvider } from '../../../dismiss/confirmation/confirmation-dialog'
import type { SyncConnection } from '../../../people/people-view-model'
import { AccountIdSchema } from '../../../../../../shared/conversations/people'
import type { KnotportProfileAuthStatus } from '../../../../../../shared/knotport-profiles/knotport-profiles'
import { KnotportAccountSettingsPane } from './KnotportAccountSettingsPane'

const SIGNED_IN = {
  knotportProfileAuthStatus: {
    activeProfileId: 'fixture',
    configured: true,
    state: 'connected',
    persistence: 'encrypted',
    cloud: {
      self: {
        knotportId: 'adamoss',
        avatar: { source: 'generated', style: 'glass', seed: 'acct_fixture_self_seed' }
      },
      cloudProfileId: 'c1',
      userId: 'acct_fixture_self',
      email: 'ada@knotport.com',
      displayName: 'Ada Moss',
      linkedAt: 1
    }
  }
} as const

const SIGNED_OUT = {
  knotportProfileAuthStatus: {
    activeProfileId: 'fixture',
    configured: true,
    state: 'local',
    persistence: 'encrypted'
  }
} as const

/** The pane refreshes the account on mount; answer with the fixture's own. */
function answerAuthStatus(status: KnotportProfileAuthStatus) {
  return (): void => {
    Reflect.set(window.api, 'knotportProfiles', {
      ...window.api.knotportProfiles,
      authStatus: async () => status
    })
    Reflect.set(window.api, 'people', {
      ...window.api.people,
      nearby: {
        snapshot: async () => ({
          revision: 0,
          state: 'off',
          expiresAt: null,
          rows: [],
          requests: []
        }),
        onChanged: () => () => {}
      },
      accountProfile: async () => ({
        ok: true,
        value: {
          accountId: AccountIdSchema.parse('acct_fixture_self'),
          knotportId: 'adamoss',
          accountNumber: '204817736',
          knotportIdChangeAvailableAt: null,
          displayName: 'Ada Moss',
          primaryEmail: 'ada@knotport.com',
          primaryEmailVerified: true,
          about: 'Distributed systems & agent tooling.',
          website: 'https://adamoss.dev',
          location: 'San Francisco, CA',
          timeZone: 'America/Los_Angeles',
          avatar: { source: 'generated', style: 'glass', seed: 'acct_fixture_self_seed' }
        }
      }),
      accountSecurity: async () => ({
        ok: true,
        value: {
          available: true,
          email: { address: 'ada@knotport.com', verified: true },
          password: { set: true, updatedAt: '2026-12-01T00:00:00Z' },
          providers: [
            {
              provider: 'google',
              email: 'ada@knotport.com',
              emailVerified: true,
              linkedAt: '2026-12-01T00:00:00Z'
            },
            {
              provider: 'github',
              username: 'adamoss',
              emailVerified: true,
              linkedAt: '2026-12-01T00:00:00Z'
            }
          ],
          sessions: [
            {
              id: 'asi_macbook',
              kind: 'app',
              appName: 'Knotport Desktop',
              deviceId: 'dev_mac_1',
              deviceName: 'Ada’s MacBook Pro',
              platform: 'macOS',
              signInMethod: 'Google',
              createdAt: '2026-12-01T00:00:00Z',
              lastUsedAt: '2026-12-07T17:45:00Z',
              current: true
            },
            {
              id: 'asi_iphone',
              kind: 'app',
              appName: 'Knotport Mobile',
              deviceId: 'dev_ios_2',
              deviceName: 'Ada’s iPhone',
              platform: 'iOS',
              signInMethod: 'Apple',
              createdAt: '2026-12-04T00:00:00Z',
              lastUsedAt: '2026-12-07T16:10:00Z',
              current: false
            }
          ],
          canManageOtherSessions: true,
          recentSignIn: true
        }
      })
    })
  }
}

function synced(connection: SyncConnection) {
  return defineFixture({
    width: 720,
    store: {
      ...SIGNED_IN
    },
    setup: answerAuthStatus(SIGNED_IN.knotportProfileAuthStatus),
    render: () => (
      <FixturePeople snapshot={readySnapshot(fixtureContacts(5), { connection })}>
        <div className="p-8">
          <KnotportAccountSettingsPane />
        </div>
      </FixturePeople>
    )
  })
}

export const connected = synced('connected')

const WITH_BENEFITS = {
  knotportProfileAuthStatus: {
    ...SIGNED_IN.knotportProfileAuthStatus,
    capabilities: { flags: { 'share.create': true, 'relay.use': true }, refreshedAt: 1 }
  }
}

/** A service that says the account has them: the three benefits show as before. */
export const connectedWithBenefits = defineFixture({
  width: 720,
  store: {
    ...WITH_BENEFITS
  },
  setup: answerAuthStatus(WITH_BENEFITS.knotportProfileAuthStatus),
  render: () => (
    <div className="p-8">
      <KnotportAccountSettingsPane />
    </div>
  )
})
export const connecting = synced('connecting')
export const disconnected = synced('disconnected')
/** Signed out: no status row; the header's sign-in is where People starts. */
export const signedOut = defineFixture({
  width: 720,
  store: SIGNED_OUT,
  setup: answerAuthStatus(SIGNED_OUT.knotportProfileAuthStatus),
  render: () => (
    <div className="p-8">
      <KnotportAccountSettingsPane />
    </div>
  )
})

// Use the desktop shell and Settings navigation, with a synthetic account and People service.
function AccountSettingsShell(): React.JSX.Element {
  const chrome = useAppChromeLayout()
  const stage = useSpatialBudget(chrome)
  const floatingWorkspace = useFloatingWorkspacePanel()
  return (
    <FixturePeople snapshot={readySnapshot(fixtureContacts(5))}>
      <ConfirmationDialogProvider>
        <LinkRoutingPreferenceDialogProvider>
          <div className="app-layout -m-4" style={{ height: '100vh' }}>
            <StageContext value={stage}>
              <AppWorkspaceShell
                layout={{ ...chrome, rightSidebarOpen: stage.rightSidebarOpen }}
                floatingWorkspace={floatingWorkspace}
              />
            </StageContext>
            <Toaster closeButton />
          </div>
        </LinkRoutingPreferenceDialogProvider>
      </ConfirmationDialogProvider>
    </FixturePeople>
  )
}

export const accountSettingsShell = defineFixture({
  width: 1440,
  store: { ...SIGNED_IN, activeView: 'settings', workspaceSessionReady: true },
  setup: () => {
    Reflect.set(window.api, 'sharedBotHosts', {
      list: async () => ({ sharing: true, hosts: [], requests: [] }),
      onChanged: () => () => {}
    })
    installSharedBotHostCatalog()
    stubBots([], undefined, {
      results: {
        'bots.links.list': { ok: true, value: { links: [] } },
        'knotportAccount.status': {
          state: 'signed-in',
          email: 'ada@knotport.com',
          displayName: 'Ada Moss'
        }
      }
    })
    answerAuthStatus(SIGNED_IN.knotportProfileAuthStatus)()
    useAppStore.getState().openSettingsTarget({ pane: 'knotport-account', repoId: null })
  },
  render: () => <AccountSettingsShell />
})
