// Settings › Knotport account with People: synced and connected, multi-account 1440x900 desktop
// shells, connecting, not connected, and signed out.
import {
  Bot,
  CircleUserRound,
  Cpu,
  Globe,
  KeyRound,
  Palette,
  Plug,
  Settings,
  Shield,
  Sparkles,
  Terminal,
  Wrench
} from 'lucide-react'
import { defineFixture } from '../../../../component-fixtures/component-fixture'
import {
  FixturePeople,
  fixtureContacts,
  readySnapshot
} from '../../../../component-fixtures/fixture-people'
import {
  setup as setupSidebarBots,
  SidebarFrame,
  STORE as SIDEBAR_STORE
} from '../../../../component-fixtures/fixture-people-sidebar'
import { AppRail } from '../../../app-rail/AppRail'
import { ConfirmationDialogProvider } from '../../../dismiss/confirmation/confirmation-dialog'
import type { SyncConnection } from '../../../people/people-view-model'
import { SettingsHeader } from '../../navigation/SettingsHeader'
import { SettingsSidebar } from '../../navigation/SettingsSidebar'
import { AccountIdSchema } from '../../../../../../shared/conversations/people'
import type {
  KnotportProfileAuthStatus,
  SavedKnotportAccountSummary
} from '../../../../../../shared/knotport-profiles/knotport-profiles'
import { KnotportAccountSettingsPane } from './KnotportAccountSettingsPane'

const SIGNED_IN = {
  knotportProfileAuthStatus: {
    activeProfileId: 'fixture',
    configured: true,
    state: 'connected',
    persistence: 'encrypted',
    cloud: {
      cloudProfileId: 'c1',
      userId: 'acct_fixture_self',
      email: 'ada@knotport.com',
      displayName: 'Ada Moss',
      linkedAt: 1
    }
  }
} as const

const TWO_SAVED_ACCOUNTS: SavedKnotportAccountSummary[] = [
  {
    userId: 'acct_fixture_self',
    cloudProfileId: 'c1',
    email: 'ada@knotport.com',
    displayName: 'Ada Moss',
    knotportId: 'adamoss',
    avatar: { source: 'generated', style: 'glass', seed: 'acct_fixture_self_seed' },
    lastActiveAt: 200,
    isActive: true
  },
  {
    userId: 'acct_fixture_work',
    cloudProfileId: 'c2',
    email: 'lin.varga@northwind.dev',
    displayName: 'Lin Varga',
    knotportId: 'linvarga',
    avatar: { source: 'generated', style: 'glass', seed: 'seed-lin-varga-3' },
    lastActiveAt: 100,
    isActive: false
  }
]

const SIGNED_OUT = {
  knotportProfileAuthStatus: {
    activeProfileId: 'fixture',
    configured: true,
    state: 'local',
    persistence: 'encrypted'
  }
} as const

const SETTINGS_NAV_GROUPS = [
  {
    id: 'account',
    title: 'Account & cloud',
    sections: [
      { id: 'knotport-account', title: 'Account', icon: CircleUserRound },
      { id: 'accounts', title: 'Provider accounts', icon: KeyRound }
    ]
  },
  {
    id: 'ai',
    title: 'AI capabilities',
    sections: [
      { id: 'agents', title: 'Agents', icon: Sparkles },
      { id: 'skills', title: 'Skills', icon: Wrench },
      { id: 'mcp-servers', title: 'MCP servers', icon: Plug },
      { id: 'automations', title: 'Automations', icon: Cpu },
      { id: 'bots', title: 'Bots', icon: Bot }
    ]
  },
  {
    id: 'workspace',
    title: 'Workspace',
    sections: [
      { id: 'general', title: 'General', icon: Settings },
      { id: 'appearance', title: 'Appearance', icon: Palette },
      { id: 'terminal', title: 'Terminal', icon: Terminal },
      { id: 'browser', title: 'Browser', icon: Globe },
      { id: 'security', title: 'Security & permissions', icon: Shield }
    ]
  }
]

/** The pane refreshes the account on mount; answer with the fixture's own. */
function answerAuthStatus(
  status: KnotportProfileAuthStatus,
  savedAccounts: SavedKnotportAccountSummary[] = []
) {
  return (): void => {
    Reflect.set(window.api, 'knotportProfiles', {
      ...window.api.knotportProfiles,
      authStatus: async () => status,
      listSavedAccounts: async () => savedAccounts
    })
    Reflect.set(window.api, 'people', {
      ...window.api.people,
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
      ...SIGNED_IN,
      savedKnotportAccounts: TWO_SAVED_ACCOUNTS
    },
    setup: answerAuthStatus(SIGNED_IN.knotportProfileAuthStatus, TWO_SAVED_ACCOUNTS),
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
    ...WITH_BENEFITS,
    savedKnotportAccounts: TWO_SAVED_ACCOUNTS
  },
  setup: answerAuthStatus(WITH_BENEFITS.knotportProfileAuthStatus, TWO_SAVED_ACCOUNTS),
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

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

function AccountSettingsShell({ scrollTop = 0 }: { scrollTop?: number }): React.JSX.Element {
  return (
    <FixturePeople snapshot={readySnapshot(fixtureContacts(5))}>
      <ConfirmationDialogProvider>
        <div className="flex overflow-hidden bg-background text-foreground" style={{ height: 900 }}>
          <div className="flex w-10 shrink-0 flex-col">
            <AppRail listVisible={false} />
          </div>
          <div className="settings-view-shell flex min-h-0 min-w-0 flex-1 overflow-hidden bg-background">
            <SettingsSidebar
              activeSectionId="knotport-account"
              settings={null}
              generalGroups={SETTINGS_NAV_GROUPS}
              searchCandidates={[]}
              searchAutoFocus={false}
              onBack={() => {}}
              onSelectSection={() => {}}
              onOpenSearchResult={() => {}}
            />
            <div data-settings-card="" className="flex min-h-0 min-w-0 flex-1 flex-col">
              <SettingsHeader title="Account" onParent={() => {}} onClose={() => {}} />
              <div
                data-account-settings-scroll=""
                ref={(node) => {
                  if (node && scrollTop > 0) {
                    node.scrollTop = scrollTop
                  }
                }}
                className="min-h-0 flex-1 overflow-y-auto scrollbar-sleek [scrollbar-gutter:stable]"
              >
                <div className="mx-auto flex w-full max-w-[784px] flex-col gap-6 px-8 pt-6 pb-24">
                  <KnotportAccountSettingsPane />
                </div>
              </div>
            </div>
          </div>
        </div>
      </ConfirmationDialogProvider>
    </FixturePeople>
  )
}

export const multiAccountSettingsShell = defineFixture({
  width: 1440,
  store: {
    ...SIGNED_IN,
    savedKnotportAccounts: TWO_SAVED_ACCOUNTS,
    activeView: 'settings'
  },
  setup: answerAuthStatus(SIGNED_IN.knotportProfileAuthStatus, TWO_SAVED_ACCOUNTS),
  interact: async () => {
    await pause(120)
  },
  render: () => <AccountSettingsShell />
})

export const multiAccountSettingsSecurityShell = defineFixture({
  width: 1440,
  store: {
    ...SIGNED_IN,
    savedKnotportAccounts: TWO_SAVED_ACCOUNTS,
    activeView: 'settings'
  },
  setup: answerAuthStatus(SIGNED_IN.knotportProfileAuthStatus, TWO_SAVED_ACCOUNTS),
  interact: async (frame) => {
    await pause(120)
    const scroller = frame.querySelector<HTMLDivElement>('[data-account-settings-scroll]')
    if (scroller) {
      scroller.scrollTop = 620
    }
    await pause(60)
  },
  render: () => <AccountSettingsShell scrollTop={620} />
})

export const multiAccountSwitcherShell = defineFixture({
  width: 1440,
  store: {
    ...SIDEBAR_STORE,
    ...SIGNED_IN,
    savedKnotportAccounts: TWO_SAVED_ACCOUNTS,
    sidebarBotsHeight: 520
  },
  setup: () => {
    setupSidebarBots()
    answerAuthStatus(SIGNED_IN.knotportProfileAuthStatus, TWO_SAVED_ACCOUNTS)()
  },
  interact: async (frame) => {
    await pause(180)
    frame.ownerDocument.querySelector<HTMLButtonElement>('[data-people-account-switcher]')?.click()
    await pause(220)
  },
  render: () => (
    <FixturePeople snapshot={readySnapshot(fixtureContacts(5))}>
      <div className="flex bg-background text-foreground" style={{ height: 900 }}>
        <div className="flex w-10 shrink-0 flex-col">
          <AppRail listVisible />
        </div>
        <div className="w-72 shrink-0 border-r border-worktree-sidebar-border">
          <SidebarFrame snapshot={readySnapshot(fixtureContacts(5))} nav height={900} />
        </div>
        <div className="flex min-w-0 flex-1 flex-col justify-between p-8">
          <div className="max-w-xl space-y-2">
            <p className="text-sm font-semibold text-foreground">People chat workspace</p>
            <p className="text-xs leading-5 text-muted-foreground">
              Switch between saved Knotport accounts directly from the People header or the
              bottom-left account rail without restarting the desktop app.
            </p>
          </div>
        </div>
      </div>
    </FixturePeople>
  )
})
