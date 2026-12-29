// Settings controls that change their words, numbers or messages when pressed, each stepped through the
// states that used to move their neighbours. tests/component-fixtures/settings-press-stability.spec.ts
// presses "Next" and requires that nothing moves.
import { useState, type ReactNode } from 'react'
import { defineFixture } from '../../component-fixtures/component-fixture'
import { useFixtureStep } from '../../component-fixtures/fixture-step'
import type { ContextConnectionStatus } from '../../../../shared/context-adapters/types'
import type { TaskProviderReadiness } from './tasks/task-source-setup-state'
import type { UiLanguage } from '../../../../shared/i18n/ui-language'
import type { UpdateStatus } from '../../../../shared/updater/update-status-types'
import { getDefaultVoiceSettings } from '../../../../shared/knotport-profiles/constants'
import { makeRepo } from '../activity/threads/activity-thread-projection.test-fixture'
import { i18n, loadRendererUiLanguage } from '@/i18n/i18n'
import { useAppStore } from '@/store'
import { Button } from '../ui/button'
import { KnotportDeviceSelfConfirmation } from './accounts/knotport/KnotportDeviceSelfConfirmation'
import {
  createDeviceConfirmationFlow,
  type DeviceConfirmationSnapshot
} from './accounts/knotport/device-confirmation-flow'
import { ConnectionRow } from './integrations/ConnectionRow'
import { ConnectionStatusBadge } from './integrations/ConnectionStatusBadge'
import { MobilePairingQrSection } from './mobile/pairing/MobilePairingQrSection'
import { AgentCoverageChip } from './orchestration/OrchestrationSkillAgentCoverage'
import { RepositoryFormatterSection } from './repository/RepositoryFormatterSection'
import { RepositoryHookScriptSetting } from './repository/hooks/RepositoryHookScriptSetting'
import { SettingsGroup } from './section-layout/SettingsGroup'
import { FIXTURE_TIME, stubApi } from './settings-async-page-fixtures'
import { TaskSourceProviderCard } from './tasks/TaskSourceProviderCard'
import { UpdateStatusRow } from './updates/UpdateStatusRow'
import { getUpdateStatusRowModel } from './updates/update-status-row-model'
import { VoiceMicrophoneSetting } from './voice/VoiceMicrophoneSetting'
import { VoiceMicrophoneTestPanel } from './voice/VoiceMicrophoneTestPanel'
import type {
  VoiceMicrophoneTestHeard,
  VoiceMicrophoneTestPhase
} from './voice/use-voice-microphone-test'

const noop = (): void => {}

/** The step button leads, so growth above the line below shows there and nowhere else. */
function Scene({ next, children }: { next?: ReactNode; children: ReactNode }): React.JSX.Element {
  return (
    <div className="settings-view-shell @container/settings-page bg-background p-4 text-foreground">
      <div className="space-y-4">
        {next}
        {children}
        <p data-below="" className="text-xs">
          The line below
        </p>
      </div>
    </div>
  )
}

const CODE_IMAGE = (fill: string): string =>
  `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 2 2"><path fill="${fill}" d="M0 0h1v1H0zM1 1h1v1H1z"/></svg>`)}`

const LINK = (length: number): string => `knotport://pair?code=${'k7Qx2'.repeat(length)}`

type PairingState = Pick<
  Parameters<typeof MobilePairingQrSection>[0],
  | 'qrDataUrl'
  | 'qrSize'
  | 'qrError'
  | 'pairingUrl'
  | 'endpoint'
  | 'refreshesAutomatically'
  | 'loading'
  | 'replacing'
>

const NO_CODE: PairingState = {
  qrDataUrl: null,
  qrSize: null,
  qrError: false,
  pairingUrl: null,
  endpoint: null,
  refreshesAutomatically: false,
  loading: false,
  replacing: false
}
const FIRST_CODE: PairingState = {
  ...NO_CODE,
  qrDataUrl: CODE_IMAGE('#111'),
  qrSize: 178,
  pairingUrl: LINK(40),
  endpoint: 'ws://192.0.2.12:7768'
}
const SECOND_CODE: PairingState = {
  ...FIRST_CODE,
  qrDataUrl: CODE_IMAGE('#222'),
  qrSize: 226,
  pairingUrl: LINK(120),
  refreshesAutomatically: true
}

/** A phone's pairing code: asked for, shown, replaced, dropped by a new address, and made again. */
const PAIRING_STATES: PairingState[] = [
  NO_CODE,
  { ...NO_CODE, loading: true },
  FIRST_CODE,
  { ...NO_CODE, loading: true, replacing: true },
  SECOND_CODE,
  NO_CODE,
  { ...NO_CODE, loading: true },
  { ...SECOND_CODE, qrDataUrl: null, qrSize: null, qrError: true },
  FIRST_CODE
]

function PairingScene(): React.JSX.Element {
  const [step, next] = useFixtureStep('pairing')
  return (
    <Scene next={next}>
      <MobilePairingQrSection
        {...PAIRING_STATES[Math.min(step, PAIRING_STATES.length - 1)]}
        codeCopied={false}
        onCodeCopiedChange={noop}
      />
    </Scene>
  )
}

export const pairing = defineFixture({ width: 760, render: () => <PairingScene /> })

const TEST_STATES: [VoiceMicrophoneTestPhase, VoiceMicrophoneTestHeard | null][] = [
  [{ kind: 'idle' }, null],
  [{ kind: 'starting' }, null],
  [{ kind: 'recording', seconds: 0 }, null],
  [{ kind: 'recording', seconds: 10 }, null],
  [{ kind: 'playing', seconds: 1, total: 4 }, { kind: 'listening' }],
  [
    { kind: 'playing', seconds: 3, total: 4 },
    { kind: 'heard', text: 'Move the release notes to Friday and tell Mara.' }
  ],
  [
    { kind: 'done', total: 4, heardSpeech: true },
    {
      kind: 'heard',
      text: 'Move the release notes to Friday and tell Mara that the build machine needs a restart before then, or the overnight run will fail the same way again. '.repeat(
        2
      )
    }
  ],
  [{ kind: 'done', total: 4, heardSpeech: false }, { kind: 'failed' }],
  [{ kind: 'failed', error: 'busy' }, null],
  [{ kind: 'starting' }, null]
]

function MicrophoneTestScene({ model }: { model?: string }): React.JSX.Element {
  const [step, next] = useFixtureStep('voice')
  const [phase, heard] = TEST_STATES[Math.min(step, TEST_STATES.length - 1)]
  return (
    <Scene next={next}>
      <div data-test-panel="">
        <VoiceMicrophoneTestPanel
          phase={phase}
          heard={model ? heard : null}
          level={0.4}
          modelLabel={model}
          microphoneError={() => 'Another app is using the microphone.'}
          onStop={noop}
          onSkip={noop}
          onPlayAgain={noop}
          onTestAgain={noop}
        />
      </div>
    </Scene>
  )
}

export const microphoneTest = defineFixture({
  width: 760,
  render: () => <MicrophoneTestScene model="Parakeet" />
})

export const microphoneTestWithoutModel = defineFixture({
  width: 760,
  render: () => <MicrophoneTestScene />
})

const voiceSettings = getDefaultVoiceSettings()

/** Opened by a press, so the first scan of the microphones is still on its way when it shows. */
function MicrophoneScene(): React.JSX.Element {
  const [open, setOpen] = useState(false)
  return (
    <Scene
      next={
        <Button size="xs" variant="ghost" data-open-page="" onClick={() => setOpen(!open)}>
          {open ? 'Close' : 'Open'}
        </Button>
      }
    >
      <div data-page="">
        {open ? (
          <SettingsGroup title="Microphone">
            <VoiceMicrophoneSetting voiceSettings={voiceSettings} onUpdateVoiceSettings={noop} />
          </SettingsGroup>
        ) : null}
      </div>
    </Scene>
  )
}

/** A test answers the scan itself, through `navigator.mediaDevices`. */
export const microphone = defineFixture({
  width: 760,
  setup: () => {
    stubApi('developerPermissions', {
      request: async () => ({ id: 'microphone', status: 'denied', openedSystemSettings: true })
    })
  },
  render: () => <MicrophoneScene />
})

const DOWNLOADS = [0, 9, 10, 99, 100]
const UPDATE_STATES: UpdateStatus[] = [
  { state: 'idle' },
  { state: 'checking', userInitiated: true },
  { state: 'not-available', userInitiated: true },
  ...DOWNLOADS.map((percent): UpdateStatus => ({ state: 'downloading', percent, version: '2.4.0' }))
]

const neverAnswers = (): Promise<never> => new Promise(() => {})

/** What the confirmation shows at each step, in place of waits that count down by the clock. */
const confirmationWaits: Partial<DeviceConfirmationSnapshot>[] = [
  { sendWaitSeconds: 60 },
  { sendWaitSeconds: 10, busy: 'confirming' },
  { sendWaitSeconds: 9, confirmWaitSeconds: 10 },
  { sendWaitSeconds: 0, confirmWaitSeconds: 9 },
  { confirmWaitSeconds: 0 },
  { busy: 'sending' },
  { sendWaitSeconds: 60 }
]

function useConfirmationFlow(step: number): ReturnType<typeof createDeviceConfirmationFlow> {
  const [flow] = useState(() =>
    createDeviceConfirmationFlow({
      requestCode: neverAnswers,
      confirm: neverAnswers
    })
  )
  const [snapshots] = useState(() =>
    confirmationWaits.map((waits): DeviceConfirmationSnapshot => ({
      challenge: { verificationId: 'code', expiresAt: FIXTURE_TIME },
      busy: null,
      feedback: 'accepted',
      sendWaitSeconds: 0,
      confirmWaitSeconds: 0,
      ...waits
    }))
  )
  return { ...flow, getSnapshot: () => snapshots[Math.min(step, snapshots.length - 1)] }
}

function NumbersScene(): React.JSX.Element {
  const [step, next] = useFixtureStep('numbers')
  const status = UPDATE_STATES[Math.min(step, UPDATE_STATES.length - 1)]
  const flow = useConfirmationFlow(step)
  return (
    <Scene next={next}>
      <SettingsGroup title="About">
        <div data-settings-row="" className="py-3">
          <UpdateStatusRow
            model={getUpdateStatusRowModel(status, {
              showManualRestart: false,
              retainedVersion: null,
              canSkipDelay: true,
              now: FIXTURE_TIME
            })}
            status={status}
            appVersion="2.3.0"
            iconUrl={CODE_IMAGE('#888')}
            onDownload={noop}
            onRestart={noop}
          />
        </div>
      </SettingsGroup>
      <SettingsGroup title="Devices">
        <KnotportDeviceSelfConfirmation
          email="ada@example.test"
          passwordSet
          flow={flow}
          onSecurityChanged={noop}
        />
      </SettingsGroup>
    </Scene>
  )
}

export const numbers = defineFixture({ width: 760, render: () => <NumbersScene /> })

const CONNECTION_STATES: ContextConnectionStatus[] = [
  'connected',
  'syncing',
  'needs_reauth',
  'error',
  'disconnected'
]
const TASK_STATES: Omit<TaskProviderReadiness, 'visible'>[] = [
  { connected: false, checking: true },
  { connected: false, checking: false },
  { connected: true, checking: false, skillInstalled: false },
  { connected: true, checking: false, unavailable: true },
  { connected: true, checking: false, skillInstalled: true }
]
const AGENT_STATES = [
  { installed: false },
  { installed: true },
  { installed: false, needsAttention: true },
  { installed: true },
  { installed: false }
]

function StatusesScene(): React.JSX.Element {
  const [step, next] = useFixtureStep('statuses')
  const index = Math.min(step, CONNECTION_STATES.length - 1)
  return (
    <Scene next={next}>
      <SettingsGroup title="Connections">
        <ConnectionRow
          icon={<span className="size-4 rounded bg-foreground/20" />}
          name="Calendar"
          detail="Events and free time, for every bot you allow to read them."
          status={<ConnectionStatusBadge status={CONNECTION_STATES[index]} />}
          actions={
            <Button size="xs" variant="outline">
              Manage
            </Button>
          }
        />
      </SettingsGroup>
      <SettingsGroup title="Tasks">
        <TaskSourceProviderCard
          icon={null}
          name="Tracker"
          description="Issues and projects, with their comments, for the agents that work on them in this project."
          readiness={{ ...TASK_STATES[index], visible: true }}
          visible
          canHide
          defaultExpanded={false}
          onToggleVisible={noop}
        />
      </SettingsGroup>
      <div data-agent-chip="" className="w-56">
        <AgentCoverageChip status={{ agent: 'codex', label: 'Codex', ...AGENT_STATES[index] }} />
      </div>
    </Scene>
  )
}

export const statuses = defineFixture({ width: 760, render: () => <StatusesScene /> })

/** Refuses the first save, then keeps the next one, each after a moment on the wire. */
function FormsScene(): React.JSX.Element {
  const [repo, setRepo] = useState(() => makeRepo('website', 'website'))
  const [saves, setSaves] = useState(0)
  const [script, setScript] = useState('')
  return (
    <Scene>
      <RepositoryFormatterSection
        repo={repo}
        forceVisible
        updateRepo={async (_id, updates) => {
          await new Promise((resolve) => setTimeout(resolve, 200))
          setSaves(saves + 1)
          if (saves === 0) {
            return false
          }
          setRepo({ ...repo, ...updates })
          return true
        }}
      />
      <SettingsGroup title="Scripts">
        <div data-settings-row="" className="py-4">
          <RepositoryHookScriptSetting
            field={{
              name: 'setup',
              label: 'Setup',
              description: 'Runs when a workspace is created.',
              placeholder: 'pnpm install'
            }}
            value={script}
            hasShared={false}
            sharedScript={undefined}
            onChange={setScript}
            onCommit={noop}
          />
        </div>
      </SettingsGroup>
    </Scene>
  )
}

export const forms = defineFixture({ width: 760, render: () => <FormsScene /> })

/** Every scene above at the width the page has in the smallest window, in a language of its own. */
function narrowIn(uiLanguage: UiLanguage): ReturnType<typeof defineFixture> {
  return defineFixture({
    width: 400,
    setup: () => {
      microphone.setup?.()
      useAppStore.setState(({ settings }) => ({
        settings: settings && { ...settings, uiLanguage }
      }))
    },
    interact: async () => {
      await i18n.changeLanguage(await loadRendererUiLanguage(uiLanguage))
    },
    render: () => (
      <>
        <PairingScene />
        <MicrophoneTestScene model="Parakeet" />
        <MicrophoneScene />
        <NumbersScene />
        <StatusesScene />
        <FormsScene />
      </>
    )
  })
}

export const narrowGerman = narrowIn('de')
export const narrowRussian = narrowIn('ru')
export const narrowJapanese = narrowIn('ja')
