// Settings sections whose reads tests/component-fixtures/settings-failed-answers.spec.ts refuses, each on the
// late-loading page settings-async.spec.ts uses, with the toaster their failures may speak through.
import { useEffect, useState } from 'react'
import { Toaster } from '@/components/ui/sonner'
import { i18n, loadRendererUiLanguage } from '@/i18n/i18n'
import { useAppStore } from '@/store'
import type { UiLanguage } from '../../../../shared/i18n/ui-language'
import { applyAddressLanguage } from '../../component-fixtures/fixture-address-language'
import {
  getDefaultSettings,
  getDefaultVoiceSettings
} from '../../../../shared/knotport-profiles/constants'
import { getDefaultWorkspaceCleanupRules } from '../../../../shared/workspace-cleanup/workspace-cleanup-policy'
import type { WorkspaceCleanupReport } from '../../../../shared/workspace-cleanup/workspace-cleanup-run'
import { AccountsPane } from './accounts/AccountsPane'
import { AntigravityAccountsSection } from './accounts/providers/AntigravityAccountsSection'
import { BotSkillsSection } from './bots/BotSkillsSection'
import { CliSection } from './cli/install/CliSection'
import { LOCAL_SETTINGS_HOST_SCOPE } from './host-scope/settings-host-scope'
import { McpServersPane } from './mcp-servers/McpServersPane'
import { MobilePairedDevicesSection } from './mobile/pairing/MobilePairedDevicesSection'
import { useMobilePanePairedDevices } from './mobile/use-mobile-pane-paired-devices'
import { RuntimeEnvironmentsPane } from './runtime-environments/catalog/RuntimeEnvironmentsPane'
import { RuntimeServersPageProvider } from './runtime-environments/runtime-servers-page-context'
import { stubAccountCalls, stubAccountsPage } from './settings-async-account-stubs'
import { FIXTURE_TIME, page, stubApi, WithSettings } from './settings-async-page-fixtures'
import {
  skillRepos,
  skillsBot,
  stubBotSkills,
  stubInstalledCli,
  stubWindowsCli,
  stubMcpServers
} from './settings-async-page-stubs'
import { EphemeralVmsPane } from './virtual-machines/recipes/EphemeralVmsPane'
import { VoiceMicrophoneSetting } from './voice/VoiceMicrophoneSetting'
import { WorkspaceCleanupSettingsPane } from './workspace-cleanup/WorkspaceCleanupSettingsPane'

const LOCAL = { kind: 'local' } as const
const HOST = { runtime: 'host' } as const

/** A section on the late-loading page, with the toaster its failures may speak through. */
function withToaster(
  render: () => React.ReactNode,
  setup: () => void,
  store?: Parameters<typeof page>[2]
) {
  return page(
    () => (
      <>
        {render()}
        {/* A close button, so a test can dismiss a toast the way a person does. */}
        <Toaster closeButton />
      </>
    ),
    setup,
    store
  )
}

// Each provider's list has an account only it shows, so either one failing can be told apart.
export const providerAccounts = withToaster(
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
  () => {
    stubAccountsPage()
    const { list } = window.api.codexAccounts
    stubApi('codexAccounts', {
      list: async () => {
        const roster = await list()
        return {
          ...roster,
          accounts: roster.accounts.map((account) => ({ ...account, email: 'ci@example.test' }))
        }
      }
    })
  }
)

// Spaced as Settings spaces the page's groups.
export const mcpServers = withToaster(
  () => (
    <div className="flex flex-col gap-7">
      <McpServersPane target={LOCAL} hostName="This computer" onOpenServer={() => {}} />
    </div>
  ),
  () => stubMcpServers()
)

// The same page with two servers from plugins, which come with the host's list, in the language the
// address may name after the fixture's own (`&language=de`).
export const mcpPluginServers = withToaster(
  () => (
    <div className="flex flex-col gap-7">
      <McpServersPane target={LOCAL} hostName="This computer" onOpenServer={() => {}} />
    </div>
  ),
  () => {
    stubMcpServers({ plugins: true })
    applyAddressLanguage()
  }
)

export const agyAccounts = withToaster(
  () => (
    <AntigravityAccountsSection
      owner={LOCAL}
      accountSwitchingEnabled
      reorderEnabled
      target={HOST}
      label="This computer"
      ownerPlatform="darwin"
    />
  ),
  stubAccountCalls
)

export const cli = withToaster(
  () => (
    <WithSettings>
      {(settings) => <CliSection currentPlatform="darwin" settings={settings} />}
    </WithSettings>
  ),
  stubInstalledCli
)

export const cliWindows = withToaster(
  () => (
    <WithSettings>
      {(settings) => <CliSection currentPlatform="win32" settings={settings} />}
    </WithSettings>
  ),
  stubWindowsCli
)

export const botSkills = withToaster(
  () => <BotSkillsSection bot={skillsBot} onChange={() => {}} />,
  () => stubBotSkills()
)

// The same bot on a computer with three projects to choose from in Link a project, in the language the
// address may name after the fixture's own (`&language=de`).
export const botSkillProjects = withToaster(
  () => (
    <BotSkillsSection
      bot={skillsBot}
      // Said in the console, so a test can tell no project was linked or let go.
      onChange={(projects) => console.info('[fixture] linked projects', projects.join(','))}
    />
  ),
  () => {
    stubBotSkills({ everyProject: true })
    applyAddressLanguage()
  },
  { repos: skillRepos }
)

const cleanupStartedAt = FIXTURE_TIME - 60 * 60 * 1000

/** One hourly run that removed a merged workspace. */
const cleanupReport: WorkspaceCleanupReport = {
  running: false,
  nextRunAt: FIXTURE_TIME,
  runs: [
    {
      id: 'run-1',
      trigger: 'hourly',
      startedAt: cleanupStartedAt,
      finishedAt: cleanupStartedAt + 4_000,
      counts: { removed: 1, archived: 0, kept: 0, failed: 0 },
      freedBytes: 412_000_000,
      chatHistory: { deleted: 38, failed: 0, freedBytes: 214_000_000 },
      rows: [
        {
          worktreeId: 'app::/home/fixture/workspaces/app/login-form',
          repoId: 'app',
          repoName: 'app',
          displayName: 'login-form',
          branch: 'login-form',
          path: '/home/fixture/workspaces/app/login-form',
          outcome: 'removed',
          reason: 'merged',
          prNumber: 12,
          sizeBytes: 412_000_000
        }
      ]
    }
  ]
}

function CleanupPane(): React.JSX.Element {
  const current = useAppStore((state) => state.settings)
  return (
    <WorkspaceCleanupSettingsPane
      hostScope={LOCAL_SETTINGS_HOST_SCOPE}
      settings={current}
      updateSettings={(updates) =>
        useAppStore.setState((state) => ({ settings: { ...state.settings!, ...updates } }))
      }
    />
  )
}

export const cleanupActivity = withToaster(
  () => <CleanupPane />,
  () =>
    stubApi('runtime', {
      call: async ({ method }: { method: string }) => ({
        id: 'fixture',
        ok: true,
        result: method === 'workspaceCleanup.report' ? cleanupReport : { evaluatedAt: 0, rows: [] }
      })
    }),
  {
    settings: {
      ...getDefaultSettings('/home/fixture'),
      workspaceCleanupPolicy: { ...getDefaultWorkspaceCleanupRules(), merged: { enabled: true } }
    }
  }
)

/** The event the spec sends for main's devices-changed push, which makes the phone list read again. */
const DEVICES_CHANGED_EVENT = 'fixture-devices-changed'
/** The event the spec sends with `true` or `false` for a pairing QR code on the page, or none. */
const QR_CODE_EVENT = 'fixture-qr-code'

export const recipes = page(
  () => (
    <>
      <EphemeralVmsPane />
      <Toaster />
    </>
  ),
  () =>
    stubApi('ephemeralVm', {
      listRecipeCatalog: async () => [
        {
          repoId: 'website',
          repoName: 'website',
          repoPath: '/home/fixture/website',
          recipes: [
            { id: 'dev', name: 'Dev box', create: './create.sh' },
            { id: 'gpu', name: 'GPU box', create: './create-gpu.sh' }
          ],
          diagnostics: []
        }
      ],
      listCredentialEnvNames: async () => []
    })
)

/** The paired phones as the Mobile page wires them: read once a visit, and again on the push. */
function PairedPhones(): React.JSX.Element {
  const paired = useMobilePanePairedDevices()
  const { devicesLoaded, loadDevices } = paired
  useEffect(() => {
    if (!devicesLoaded) {
      void loadDevices()
    }
  }, [devicesLoaded, loadDevices])
  // With a QR code on the page, the empty sentence says to scan it.
  const [hasQrCode, setHasQrCode] = useState(false)
  useEffect(() => {
    const onQrCode = (event: Event): void => {
      if (event instanceof CustomEvent) {
        setHasQrCode(event.detail === true)
      }
    }
    window.addEventListener(QR_CODE_EVENT, onQrCode)
    return () => window.removeEventListener(QR_CODE_EVENT, onQrCode)
  }, [])
  return (
    <MobilePairedDevicesSection
      devices={paired.devices}
      loading={!devicesLoaded && !paired.devicesLoadError}
      loadError={paired.devicesLoadError}
      retrying={paired.retryingDevices}
      onRetry={paired.retryLoadDevices}
      hasQrCode={hasQrCode}
      onRevokeDevice={(deviceId) => void paired.revokeDevice(deviceId)}
    />
  )
}

function stubPhones(names: readonly string[]): void {
  stubApi('mobile', {
    listDevices: async () => ({
      devices: names.map((name, index) => ({
        deviceId: `phone-${index + 1}`,
        name,
        pairedAt: FIXTURE_TIME,
        lastSeenAt: 0
      }))
    }),
    onDevicesChanged: (listener: () => void) => {
      window.addEventListener(DEVICES_CHANGED_EVENT, listener)
      return () => window.removeEventListener(DEVICES_CHANGED_EVENT, listener)
    }
  })
}

const pairedPhonesPage = (names: readonly string[]) =>
  page(
    () => (
      <>
        <PairedPhones />
        <Toaster />
      </>
    ),
    () => stubPhones(names)
  )

export const phones = pairedPhonesPage(['Test phone'])
export const noPhones = pairedPhonesPage([])

/** No phones paired, in one of the languages whose failed line is longest beside Try again. */
const noPhonesIn = (uiLanguage: UiLanguage): typeof noPhones => ({
  ...noPhones,
  setup: () => {
    noPhones.setup?.()
    useAppStore.setState(({ settings }) => ({ settings: settings && { ...settings, uiLanguage } }))
  },
  interact: async () => {
    await i18n.changeLanguage(await loadRendererUiLanguage(uiLanguage))
  }
})

export const noPhonesRussian = noPhonesIn('ru')
export const noPhonesGerman = noPhonesIn('de')
export const noPhonesPortuguese = noPhonesIn('pt')

/** A fixture in the language its address names after the fixture's own (`&language=de`). */
const inAddressLanguage = (fixture: typeof noPhones): typeof noPhones => ({
  ...fixture,
  setup: () => {
    fixture.setup?.()
    applyAddressLanguage()
  },
  interact: async () => {
    const uiLanguage = useAppStore.getState().settings?.uiLanguage
    if (uiLanguage) {
      await i18n.changeLanguage(await loadRendererUiLanguage(uiLanguage))
    }
  }
})

export const noPhonesTranslated = inAddressLanguage(noPhones)

// A computer whose microphones are listed without names until access is granted, which the system then
// refuses when asked.
export const microphoneDenied = withToaster(
  () => (
    <VoiceMicrophoneSetting
      voiceSettings={getDefaultVoiceSettings()}
      onUpdateVoiceSettings={() => {}}
    />
  ),
  () => {
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        enumerateDevices: async () => [
          { kind: 'audioinput', deviceId: '', groupId: '', label: '' }
        ],
        getUserMedia: async () => {
          throw new DOMException('Permission denied', 'NotAllowedError')
        },
        addEventListener: () => {},
        removeEventListener: () => {}
      }
    })
    stubApi('developerPermissions', {
      request: async () => ({ id: 'microphone', status: 'denied', openedSystemSettings: false })
    })
  }
)

// The servers page with none saved, on this computer. Its SSH hosts read is the one the spec refuses.
export const sshHosts = withToaster(
  () => (
    <RuntimeServersPageProvider>
      <WithSettings>
        {(settings) => (
          <RuntimeEnvironmentsPane
            settings={settings}
            canGeneratePairingUrl={false}
            allowLocalRuntime
            setActiveRuntimeEnvironmentPreference={async () => true}
          />
        )}
      </WithSettings>
    </RuntimeServersPageProvider>
  ),
  () => {
    const previous = window.api
    const managed = previous.runtimeEnvironments.managedKnotportd
    // The managed catalog reads with the API object it was given, so these parts are plain objects.
    const api: typeof window.api = Object.create(previous)
    window.api = Object.assign(api, {
      runtimeEnvironments: {
        ...previous.runtimeEnvironments,
        list: async () => [],
        managedKnotportd: managed
          ? { ...managed, listPendingMigrations: async () => [] }
          : undefined
      },
      ssh: { ...previous.ssh, listTargets: async () => [] }
    })
  },
  {
    runtimeEnvironments: [],
    runtimeEnvironmentCatalogHydrated: true,
    remoteServerUpdates: new Map(),
    refreshRemoteServerUpdates: async () => {},
    readRuntimeHostStatusSnapshots: async () => {}
  }
)

export const sshHostsTranslated = inAddressLanguage(sshHosts)
export const cliTranslated = inAddressLanguage(cli)
export const cliWindowsTranslated = inAddressLanguage(cliWindows)
export const botSkillsTranslated = inAddressLanguage(botSkills)
export const providerAccountsTranslated = inAddressLanguage(providerAccounts)
