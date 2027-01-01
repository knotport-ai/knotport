// Account sections whose contents arrive late, each behind a button that opens and closes it the way
// switching tabs does. tests/component-fixtures/settings-async.spec.ts holds their calls back.
import { createEmptyRateLimitState } from '../../../../shared/agent-usage/rate-limits/rate-limit-state-factory'
import { AccountsPane } from './accounts/AccountsPane'
import { KnotportSecurityDevicesCard } from './accounts/knotport/KnotportSecurityDevicesCard'
import { AntigravityAccountsSection } from './accounts/providers/AntigravityAccountsSection'
import { CopilotAccountsSection } from './accounts/providers/CopilotAccountsSection'
import { CursorAccountsSection } from './accounts/providers/CursorAccountsSection'
import { GrokAccountsSection } from './accounts/providers/GrokAccountsSection'
import { ManagedDataAccountsSection } from './accounts/providers/ManagedDataAccountsSection'
import { LOCAL_SETTINGS_HOST_SCOPE } from './host-scope/settings-host-scope'
import {
  cliUsage,
  stubAccountCalls,
  stubAccountsPage,
  stubProviderSignIns
} from './settings-async-account-stubs'
import { FIXTURE_TIME, page, stubApi, WithSettings } from './settings-async-page-fixtures'

const LOCAL = { kind: 'local' } as const

export const accounts = page(
  () => (
    <WithSettings>
      {(settings, updateSettings) => (
        <AccountsPane
          settings={settings}
          updateSettings={updateSettings}
          updateSettingsOrThrow={updateSettings}
          hostScope={LOCAL_SETTINGS_HOST_SCOPE}
        />
      )}
    </WithSettings>
  ),
  stubAccountsPage
)

export const signIns = page(
  () => (
    <div className="space-y-6">
      <CopilotAccountsSection host="local" />
      <CursorAccountsSection host="local" />
      <GrokAccountsSection host="local" />
    </div>
  ),
  stubProviderSignIns,
  { rateLimits: createEmptyRateLimitState(cliUsage('mara', 12, FIXTURE_TIME)) }
)

export const managed = page(
  () => (
    <div className="space-y-6">
      <ManagedDataAccountsSection provider="opencode" target={LOCAL} />
      <AntigravityAccountsSection
        owner={LOCAL}
        accountSwitchingEnabled
        reorderEnabled
        target={{ runtime: 'host' }}
        label="This computer"
        ownerPlatform="darwin"
      />
    </div>
  ),
  stubAccountCalls
)

export const devices = page(
  () => <KnotportSecurityDevicesCard />,
  () =>
    stubApi('people', {
      accountSecurity: async () => ({
        ok: true,
        value: {
          available: true,
          canManageOtherSessions: true,
          deviceAuthorizationState: 'authorized',
          email: { address: 'mara@example.test', verified: true },
          password: { set: true, updatedAt: null },
          providers: [],
          recentSignIn: true,
          sessions: ['Studio', 'Phone'].map((deviceName, index) => ({
            id: `session-${index}`,
            deviceId: `device-${index}`,
            deviceName,
            kind: 'app',
            appName: 'Knotport Desktop',
            platform: 'macOS',
            createdAt: '2026-12-01T00:00:00Z',
            lastUsedAt: '2026-12-07T17:45:00Z',
            current: index === 0,
            authorizationState: 'authorized'
          }))
        }
      })
    }),
  {
    knotportProfileAuthStatus: {
      activeProfileId: 'fixture',
      configured: true,
      state: 'connected',
      persistence: 'encrypted',
      cloudApiBaseUrl: 'https://sync.example.test',
      cloud: {
        cloudProfileId: 'cloud-fixture',
        userId: 'user-fixture',
        email: 'mara@example.test',
        linkedAt: 0
      }
    }
  }
)
