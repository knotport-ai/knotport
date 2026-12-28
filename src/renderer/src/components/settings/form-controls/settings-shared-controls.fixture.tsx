// The controls every settings page is built from, in the states that used to move their neighbours.
// tests/component-fixtures/click-stability.spec.ts presses them and requires that nothing moves.
import { useEffect, useState, type ReactNode } from 'react'
import { Activity, Bot, HardDrive, KeyRound, Palette, Terminal } from 'lucide-react'
import { defineFixture } from '../../../component-fixtures/component-fixture'
import type { PublicKnownRuntimeEnvironment } from '../../../../../shared/remote-runtime/host-catalog/runtime-environments'
import type { WorkspaceCleanupCandidate } from '../../../../../shared/workspace-cleanup/workspace-cleanup'
import { TaskPageViewToggle } from '../../task-page/board/TaskPageViewToggle'
import { Button } from '../../ui/button'
import { Input } from '../../ui/input'
import { Tabs, TabsList, TabsTrigger } from '../../ui/tabs'
import { ToggleGroup, ToggleGroupItem } from '../../ui/toggle-group'
import { useWorkspaceCleanupRunStore } from '../../workspace-cleanup/removal/run/workspace-cleanup-run-store'
import { ZcodeCliSetupSection } from '../agents/launch/ZcodeCliSetupSection'
import { SettingsHostScopePicker } from '../host-scope/SettingsHostScopePicker'
import { SettingsSidebar } from '../navigation/SettingsSidebar'
import { RepositoryIconTabs } from '../repository/identity/RepositoryIconTabs'
import { SettingsGroup } from '../section-layout/SettingsGroup'
import { SettingsRow, SettingsSegmentedControl } from './SettingsFormControls'
import { SettingsNavigationRow } from './SettingsNavigationRow'

const noop = (): void => {}

/** The Settings shell's density applies under its first child. */
function Page({ children }: { children: ReactNode }): React.JSX.Element {
  return (
    <div className="settings-view-shell bg-background p-4 text-foreground">
      <div className="space-y-6">{children}</div>
    </div>
  )
}

/** Counts its presses, for a scene that moves on one state at a time. */
function useStep(name: string): [number, ReactNode] {
  const [step, setStep] = useState(0)
  return [
    step,
    <Button
      key={name}
      size="xs"
      variant="ghost"
      data-step={name}
      onClick={() => setStep((current) => current + 1)}
    >
      Next
    </Button>
  ]
}

function Segments(): React.JSX.Element {
  const [size, setSize] = useState('comfortable')
  const [copy, setCopy] = useState('ask')
  const [tab, setTab] = useState('resources')
  const [source, setSource] = useState('value')
  return (
    <SettingsGroup title="Segments and tabs">
      <SettingsRow
        label="Density"
        control={
          <div data-segments="plain">
            <SettingsSegmentedControl
              value={size}
              onChange={setSize}
              options={[
                { value: 'comfortable', label: 'Comfortable' },
                { value: 'compact', label: 'Compact' },
                { value: 'wide', label: 'Full width' }
              ]}
            />
          </div>
        }
      />
      <SettingsRow
        label="Copy"
        control={
          <div data-segments="equal" className="w-72">
            <SettingsSegmentedControl
              size="sm"
              equalWidth
              value={copy}
              onChange={setCopy}
              options={[
                { value: 'ask', label: 'Ask every time' },
                { value: 'always', label: 'Always' },
                { value: 'never', label: 'Never' }
              ]}
            />
          </div>
        }
      />
      <SettingsRow
        label="Layout"
        control={
          <div data-segments="icons">
            <TaskPageViewToggle />
          </div>
        }
      />
      <SettingsRow
        label="Source"
        control={
          <div data-segments="pill">
            <ToggleGroup
              type="single"
              variant="segmented-pill"
              thumb="soft"
              value={source}
              onValueChange={(next) => next && setSource(next)}
            >
              <ToggleGroupItem value="value">
                <KeyRound aria-hidden className="size-3" />
                Value
              </ToggleGroupItem>
              <ToggleGroupItem value="vault">Vault</ToggleGroupItem>
              <ToggleGroupItem value="manager">Manager</ToggleGroupItem>
            </ToggleGroup>
          </div>
        }
      />
      <Tabs value={tab} onValueChange={setTab} className="h-9">
        <TabsList variant="line" size="header">
          <TabsTrigger value="resources">
            <Activity aria-hidden className="size-3" />
            Resources
          </TabsTrigger>
          <TabsTrigger value="terminals">
            <Terminal aria-hidden className="size-3" />
            Terminals
            <span className="font-normal text-muted-foreground tabular-nums">12</span>
          </TabsTrigger>
          <TabsTrigger value="history">History</TabsTrigger>
        </TabsList>
      </Tabs>
    </SettingsGroup>
  )
}

function Rows(): React.JSX.Element {
  const [errorStep, nextError] = useStep('error')
  const [valueStep, nextValue] = useStep('value')
  const failed = errorStep % 2 === 1
  return (
    <>
      <SettingsGroup title="Fields" action={nextError}>
        <SettingsRow
          label="Website"
          error={failed ? 'Enter a full URL starting with https://.' : undefined}
          control={<Input aria-label="Website" className="w-64" aria-invalid={failed} />}
        />
        <SettingsRow
          label="Handle"
          description="Teammates find you by this name."
          error={failed ? 'That handle is already taken.' : undefined}
          control={<Input aria-label="Handle" className="w-64" aria-invalid={failed} />}
        />
        <SettingsRow label="Row after the fields" control={<span>Control</span>} />
      </SettingsGroup>
      <SettingsGroup title="Pages" action={nextValue}>
        <SettingsNavigationRow
          title="Workspace folder"
          description="~/knotport/workspaces/a-rather-long-folder-name/that-could-wrap"
          value={valueStep > 0 ? 'Folder per project' : undefined}
          valueLoading={valueStep === 0}
          onClick={noop}
        />
        <SettingsNavigationRow
          icon={<KeyRound className="size-4" />}
          title="Secrets & environment"
          description="Declared secret names and host-local vault bindings"
          value={valueStep > 0 ? '3 env, 2 secrets' : undefined}
          onClick={noop}
        />
        <SettingsNavigationRow title="Row after the values" onClick={noop} />
      </SettingsGroup>
    </>
  )
}

function savedHost(name: string): PublicKnownRuntimeEnvironment {
  return {
    id: 'build',
    name,
    createdAt: 1,
    updatedAt: 1,
    lastUsedAt: null,
    runtimeId: null,
    endpoints: [],
    preferredEndpointId: 'build'
  }
}

const HOST_NAMES = ['Mini', 'A build machine with a name that never fits']

function HostPicker(): React.JSX.Element {
  const [step, next] = useStep('host')
  // The saved host's name arrives after the picker, then changes.
  const environments = step > 0 ? [savedHost(HOST_NAMES[(step - 1) % HOST_NAMES.length])] : []
  return (
    <div data-host-header="" className="flex h-12 items-center justify-end gap-3">
      {next}
      <SettingsHostScopePicker
        scope={{ target: { kind: 'environment', environmentId: 'build' }, available: true }}
        environments={environments}
        onChoose={noop}
      />
    </div>
  )
}

export const controls = defineFixture({
  width: 640,
  render: () => (
    <Page>
      <HostPicker />
      <Segments />
      <Rows />
    </Page>
  )
})

const NAV_SECTIONS = [
  { id: 'agents', title: 'Notification sounds and reminders', icon: Bot },
  { id: 'appearance', title: 'Appearance, themes and accessibility', icon: Palette },
  { id: 'workspace-cleanup', title: 'Workspace Cleanup', icon: HardDrive },
  { id: 'terminal', title: 'Terminal', icon: Terminal, badge: 'Beta' }
]

function cleanupCandidate(index: number): WorkspaceCleanupCandidate {
  return {
    worktreeId: `repo::/repo/ws-${index}`,
    repoId: 'repo',
    repoName: 'knotport',
    connectionId: null,
    displayName: `ws-${index}`,
    branch: `ws-${index}`,
    path: `/repo/ws-${index}`,
    reasons: ['merged'],
    blockers: [],
    lastActivityAt: 0,
    localContext: {
      terminalTabCount: 0,
      cleanEditorTabCount: 0,
      browserTabCount: 0,
      diffCommentCount: 0,
      newestDiffCommentAt: null
    },
    git: { clean: true, upstreamAhead: 0, upstreamBehind: 0, checkedAt: 0 },
    fingerprint: `ws-${index}`
  }
}

function Navigation(): React.JSX.Element {
  const [active, setActive] = useState('agents')
  const [step, next] = useStep('cleanup')
  useEffect(() => {
    const store = useWorkspaceCleanupRunStore
    if (step === 0) {
      store.setState({ run: null })
      return
    }
    // One press starts a run of twelve; the next ones finish nine, ten, then all of them.
    const deleted = [0, 0, 9, 10, 12][step] ?? 12
    store.setState({
      run: {
        id: 1,
        rows: Array.from({ length: 12 }, (_, index) => ({
          identity: `ws-${index}`,
          candidate: cleanupCandidate(index),
          status: index < deleted ? 'deleted' : 'deleting',
          failure: null,
          attempt: 1
        }))
      }
    })
  }, [step])
  return (
    <div className="flex h-96 gap-4 overflow-hidden bg-background text-foreground">
      <SettingsSidebar
        activeSectionId={active}
        settings={null}
        generalGroups={[{ id: 'general', title: 'General', sections: NAV_SECTIONS }]}
        searchCandidates={[]}
        onBack={noop}
        onSelectSection={setActive}
        onOpenSearchResult={noop}
      />
      {next}
    </div>
  )
}

export const navigation = defineFixture({ width: 520, render: () => <Navigation /> })

export const lazyPanels = defineFixture({
  width: 640,
  render: () => (
    <Page>
      <div data-lazy="emoji">
        <RepositoryIconTabs
          initialTab="letters"
          picturePanel={null}
          lettersPanel={null}
          selectedLucideName={null}
          selectedEmoji={'\u{1F332}'}
          loadingGitHub={false}
          onSetIcon={noop}
          onUseGitHubAvatar={noop}
        />
        <p data-after="">After the picker</p>
      </div>
      <div data-lazy="terminal">
        <ZcodeCliSetupSection />
        <p data-after="">After the terminal</p>
      </div>
    </Page>
  )
})
