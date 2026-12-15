// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store'
import { forgetHostModelCatalogSnapshots } from '@/runtime/native-chat/model-catalogs/host-model-catalog-snapshots'
import { callStructuredAgentModelCatalog } from '@/runtime/native-chat/requests/structured-agent-model-catalog-call'
import type { AgentSessionModelCatalogResult } from '../../../../shared/agent-session/agent-session-wire'
import {
  agentPickerDraft,
  agentPickerLaunchInputs,
  type AgentPickerDraft
} from '../../../../shared/agent-launch/picker/agent-launch-picker'
import { toRuntimeExecutionHostId } from '../../../../shared/execution-host/execution-host'
import { getDefaultSettings } from '../../../../shared/knotport-profiles/constants'
import type { RuntimeClientTarget } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { botAgentSetupFromDraft } from '../bots/BotAgentLaunchPicker'
import { AgentLaunchPicker } from './AgentLaunchPicker'
import { clearWarmAgentPickerCatalogCacheForTests } from './agent-picker-warm-catalog-cache'
import type { NewTabAgentMenuModel } from './launch-menu/new-tab-agent-menu-model'
import type { readLocalRuntimeCapabilityObservation } from '@/runtime/hosts/capabilities/local-runtime-capabilities'

vi.mock('@/runtime/native-chat/requests/structured-agent-model-catalog-call', () => ({
  callStructuredAgentModelCatalog: vi.fn(),
  targetCanWaitForModelCatalogCompletion: () => true
}))
vi.mock(
  '@/runtime/native-chat/host-capabilities/structured-agent-session-host-support',
  async (actual) => ({
    ...(await actual<Record<string, unknown>>()),
    structuredAgentSessionHostSupports: async () => true
  })
)
vi.mock('@/runtime/agent-launch-settings/agent-launch-settings-transport', async (actual) => ({
  ...(await actual<Record<string, unknown>>()),
  readHostAgentLaunchDefaults: async () => ({ settings: {}, structuredKnown: true })
}))

const capabilitiesFixture = vi.hoisted(() => ({ enabled: false }))

vi.mock('@/runtime/hosts/capabilities/local-runtime-capabilities', async (actual) => {
  const { AGENT_SESSION_COHERENT_MODEL_CATALOG_CAPABILITY } =
    await import('../../../../shared/agent-session/capabilities/structured-agent-session-surface-capabilities')
  const observation = {
    state: 'known',
    capabilities: [AGENT_SESSION_COHERENT_MODEL_CATALOG_CAPABILITY]
  }
  const original = await actual<{
    readLocalRuntimeCapabilityObservation: typeof readLocalRuntimeCapabilityObservation
  }>()
  return {
    ...original,
    readLocalRuntimeCapabilityObservation: () =>
      capabilitiesFixture.enabled ? observation : original.readLocalRuntimeCapabilityObservation()
  }
})
const local = { kind: 'local' } satisfies RuntimeClientTarget
const paired = {
  kind: 'environment',
  environmentId: 'fixture-picker-host'
} satisfies RuntimeClientTarget
const originalSettings = useAppStore.getState().settings
const reads: {
  target: RuntimeClientTarget
  params: Record<string, unknown>
  result: PromiseWithResolvers<AgentSessionModelCatalogResult>
}[] = []

afterEach(async () => {
  cleanup()
  capabilitiesFixture.enabled = false
  await act(async () => {
    for (const { result } of reads.splice(0)) {
      result.resolve({ origin: 'unknown' })
    }
  })
  useAppStore.setState({ settings: originalSettings })
  forgetHostModelCatalogSnapshots(local)
  forgetHostModelCatalogSnapshots(paired)
  clearWarmAgentPickerCatalogCacheForTests()
  vi.clearAllMocks()
})

function fixtureModel(host: RuntimeClientTarget): NewTabAgentMenuModel {
  const executionHostId =
    host.kind === 'local' ? 'local' : toRuntimeExecutionHostId(host.environmentId)
  return {
    state: 'settled',
    rows: [{ kind: 'cli', agent: 'codex', chat: true, executionHostId }],
    detection: {
      detectedIds: ['codex'],
      isLoading: false,
      isRefreshing: false,
      detectionFailed: false,
      needsServerUpdate: false,
      refresh: async () => ['codex']
    },
    pickerContext: {
      key: executionHostId,
      executionHostId,
      workspace: { kind: 'floating' },
      settings: {}
    }
  }
}

function listing(...models: [id: string, label: string][]): AgentSessionModelCatalogResult {
  return {
    origin: 'probe',
    fetchedAt: 1,
    verified: true,
    listingNamesConfiguredModel: true,
    models: models.map(([id, label], index) => ({
      id,
      label,
      isDefault: index === 0,
      efforts: [
        { value: 'low', label: 'Low' },
        { value: 'high', label: 'High' }
      ]
    }))
  }
}

function fixtureAccount(id: string) {
  useAppStore.setState({
    settings: { ...getDefaultSettings('/fixture'), activeCodexManagedAccountId: id }
  })
}

it('keeps a valid draft through a refresh and drops catalog answers from the previous account or host', async () => {
  vi.mocked(callStructuredAgentModelCatalog).mockImplementation((target, params) => {
    const result = Promise.withResolvers<AgentSessionModelCatalogResult>()
    reads.push({ target, params, result })
    return result.promise
  })
  fixtureAccount('synthetic-account-a')
  const onPick = vi.fn()
  function Picker({ host }: { host: RuntimeClientTarget }) {
    const [value, setValue] = useState<AgentPickerDraft>()
    return (
      <TooltipProvider>
        <AgentLaunchPicker
          model={fixtureModel(host)}
          agent="codex"
          selectAgentOnTab
          value={value}
          onPick={(...args) => {
            setValue(args[1])
            onPick(...args)
          }}
        />
      </TooltipProvider>
    )
  }
  const { rerender } = render(<Picker host={local} />)
  const trigger = () => screen.getByRole('button', { name: /Select agent, Codex/ })
  const open = () => fireEvent.pointerDown(trigger(), { button: 0, ctrlKey: false })
  const close = () => fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Escape' })
  const answer = async (index: number, catalog: AgentSessionModelCatalogResult) => {
    await act(async () => reads[index].result.resolve(catalog))
  }
  const waitForReads = (count: number) => waitFor(() => expect(reads).toHaveLength(count))
  const currentModel = () => document.querySelector('[cmdk-item][aria-current="true"]')?.textContent
  const highEffort = () => screen.getByRole('radio', { name: 'High' })
  const a = listing(['fixture-a', 'Fixture A'], ['fixture-a-choice', 'Fixture A Choice'])

  open()
  await waitForReads(1)
  expect(reads[0].target).toEqual(local)
  expect(screen.queryByText('Fixture A Choice')).toBeNull()
  await answer(0, a)
  fireEvent.click(await screen.findByText('Fixture A Choice'))
  fireEvent.click(highEffort())
  expect(currentModel()).toBe('Fixture A Choice')

  fireEvent.click(screen.getByRole('button', { name: 'Refresh models' }))
  await waitForReads(2)
  expect(reads[1].params).toMatchObject({ relist: true, waitForListing: true })
  await act(async () => reads[1].result.reject(new Error('synthetic catalog refusal')))
  expect(currentModel()).toBe('Fixture A Choice')
  expect(highEffort().getAttribute('aria-checked')).toBe('true')
  expect(onPick).not.toHaveBeenCalled()

  const refresh = screen.getByRole('button', { name: 'Refresh models' })
  await waitFor(() => expect(refresh).toHaveProperty('disabled', false))
  fireEvent.click(refresh)
  await waitForReads(3)
  await answer(
    2,
    listing(['fixture-a-choice', 'Fixture A Choice'], ['fixture-a-new', 'Fixture A New'])
  )
  expect(await screen.findByText('Fixture A New')).not.toBeNull()
  expect(currentModel()).toBe('Fixture A Choice')
  expect(highEffort().getAttribute('aria-checked')).toBe('true')
  fireEvent.click(screen.getByRole('button', { name: 'Apply' }))
  expect(onPick.mock.lastCall?.[1]).toMatchObject({
    choices: { model: 'fixture-a-choice', options: { effort: 'high' } }
  })

  // A warm reopen displays its verified rows while the background revalidation is unresolved.
  await waitFor(() => expect(screen.queryByRole('combobox')).toBeNull())
  open()
  await waitForReads(4)
  expect(await screen.findByText('Fixture A New')).not.toBeNull()
  expect(currentModel()).toBe('Fixture A Choice')
  expect(highEffort().getAttribute('aria-checked')).toBe('true')

  act(() => fixtureAccount('synthetic-account-b'))
  await waitForReads(5)
  expect(screen.queryByText('Fixture A New')).toBeNull()
  await answer(4, listing(['fixture-b', 'Fixture B']))
  expect(await screen.findByText('Fixture B')).not.toBeNull()
  expect(screen.queryByRole('radio', { name: 'High', checked: true })).toBeNull()
  fireEvent.click(screen.getByText('Fixture B'))
  expect(highEffort().getAttribute('aria-checked')).toBe('false')
  await answer(3, listing(['late-account-a', 'Late Account A']))
  expect(screen.queryByText('Late Account A')).toBeNull()

  close()
  await waitFor(() => expect(screen.queryByRole('combobox')).toBeNull())
  open()
  await waitForReads(6)
  rerender(<Picker host={paired} />)
  await waitForReads(7)
  expect(reads[6].target).toEqual(paired)
  expect(screen.queryByText('Fixture B')).toBeNull()
  await answer(6, listing(['fixture-paired', 'Fixture Paired']))
  await answer(5, listing(['late-local', 'Late Local Host']))
  expect(await screen.findByText('Fixture Paired')).not.toBeNull()
  expect(screen.queryByText('Late Local Host')).toBeNull()
  expect(onPick).toHaveBeenCalledTimes(1)
})

it('drops unsupported Fast and effort when a verified launch model loses them', async () => {
  capabilitiesFixture.enabled = true
  vi.mocked(callStructuredAgentModelCatalog).mockImplementation((target, params) => {
    const result = Promise.withResolvers<AgentSessionModelCatalogResult>()
    reads.push({ target, params, result })
    return result.promise
  })
  fixtureAccount('synthetic-capabilities-account')
  const onPick = vi.fn()
  function Picker() {
    const [value, setValue] = useState<AgentPickerDraft>()
    return (
      <TooltipProvider>
        <AgentLaunchPicker
          model={fixtureModel(local)}
          agent="codex"
          selectAgentOnTab
          draftForEntry={(entry) => agentPickerDraft(entry, 'chat')}
          value={value}
          onPick={(_agent, draft, entry) => {
            if (draft) {
              expect(draft.surface).toBe('chat')
              setValue(draft)
              const inputs = agentPickerLaunchInputs(draft, entry)
              onPick(
                inputs.chatSessionOptions ?? inputs.sessionOptions,
                botAgentSetupFromDraft('codex', draft, entry).launch
              )
            }
          }}
        />
      </TooltipProvider>
    )
  }
  function modelCatalog(reduced: boolean): AgentSessionModelCatalogResult {
    return {
      origin: 'probe',
      fetchedAt: 1,
      verified: true,
      models: [
        {
          id: 'fixture-primary',
          label: 'Fixture Primary',
          isDefault: true,
          supportsFastMode: !reduced,
          serviceTiers: reduced ? [] : [{ value: 'priority', label: 'Fast' }],
          efforts: [
            { value: 'low', label: 'Low' },
            reduced ? { value: 'medium', label: 'Medium' } : { value: 'high', label: 'High' }
          ]
        }
      ]
    }
  }
  const answer = async (index: number, reduced: boolean) => {
    await waitFor(() => expect(reads.length).toBeGreaterThan(index))
    await act(async () => reads[index].result.resolve(modelCatalog(reduced)))
  }
  const open = () =>
    fireEvent.pointerDown(screen.getByRole('button', { name: /Select agent, Codex/ }), {
      button: 0,
      ctrlKey: false
    })
  const fast = () => screen.getByRole('button', { name: 'Fast' })
  const apply = () => fireEvent.click(screen.getByRole('button', { name: 'Apply' }))

  render(<Picker />)
  open()
  await answer(0, false)
  fireEvent.click(await screen.findByText('Fixture Primary'))
  fireEvent.click(screen.getByRole('radio', { name: 'High' }))
  fireEvent.click(fast())
  apply()
  expect(onPick.mock.lastCall?.[0]).toMatchObject({
    model: 'fixture-primary',
    effort: 'high',
    serviceTier: 'priority'
  })

  await waitFor(() => expect(screen.queryByRole('combobox')).toBeNull())
  open()
  expect(fast().getAttribute('aria-pressed')).toBe('true')
  expect(screen.getByRole('radio', { name: 'High', checked: true })).toBeDefined()
  await answer(1, true)
  await waitFor(() => {
    expect(screen.queryByRole('button', { name: 'Fast' })).toBeNull()
    expect(screen.queryByRole('radio', { name: 'High' })).toBeNull()
  })
  fireEvent.click(screen.getByRole('radio', { name: 'Medium' }))
  apply()
  expect(onPick.mock.lastCall?.[0]).toMatchObject({
    model: 'fixture-primary',
    effort: 'medium'
  })
  expect(onPick.mock.lastCall?.[0]?.serviceTier).toBeUndefined()
  expect(onPick.mock.lastCall?.[1]).toEqual({
    model: 'fixture-primary',
    options: { effort: 'medium' }
  })
})

it('keeps the announced launch row aligned with the highlight without applying it', async () => {
  vi.mocked(callStructuredAgentModelCatalog).mockResolvedValue(
    listing(
      ['fixture-focus-a', 'Fixture Focus A'],
      ['fixture-focus-b', 'Fixture Focus B'],
      ['fixture-focus-c', 'Fixture Focus C']
    )
  )
  fixtureAccount('synthetic-focus-catalog')
  const onPick = vi.fn()
  function Picker() {
    const [value, setValue] = useState<AgentPickerDraft | undefined>({
      agent: 'codex',
      surface: 'chat',
      choices: { model: 'fixture-focus-a' }
    })
    return (
      <TooltipProvider>
        <AgentLaunchPicker
          model={fixtureModel(local)}
          agent="codex"
          selectAgentOnTab
          draftForEntry={(entry) => agentPickerDraft(entry, 'chat')}
          value={value}
          onPick={(_agent, draft) => {
            setValue(draft)
            onPick(draft)
          }}
        />
      </TooltipProvider>
    )
  }

  render(<Picker />)
  const open = () =>
    fireEvent.pointerDown(screen.getByRole('button', { name: /Select agent, Codex/ }), {
      button: 0,
      ctrlKey: false
    })
  const model = (name: string) => screen.getByRole('option', { name: new RegExp(name) })
  const currentSearch = () => screen.getByRole('combobox')
  const announced = (name: string) =>
    waitFor(() => {
      const row = model(name)
      expect(row.getAttribute('aria-selected')).toBe('true')
      expect(currentSearch().getAttribute('aria-activedescendant')).toBe(row.id)
    })

  open()
  await announced('Fixture Focus A')
  act(() => currentSearch().focus())
  fireEvent.keyDown(currentSearch(), { key: 'ArrowDown', code: 'ArrowDown' })
  await announced('Fixture Focus B')
  expect(model('Fixture Focus A').getAttribute('aria-current')).toBe('true')
  expect(model('Fixture Focus B').getAttribute('aria-current')).toBeNull()
  expect(onPick).not.toHaveBeenCalled()

  fireEvent.keyDown(currentSearch(), { key: 'End', code: 'End', ctrlKey: true })
  await announced('Fixture Focus C')
  expect(model('Fixture Focus A').getAttribute('aria-current')).toBe('true')
  expect(onPick).not.toHaveBeenCalled()

  fireEvent.change(currentSearch(), { target: { value: 'Fixture Focus B' } })
  await announced('Fixture Focus B')
  expect(screen.queryByRole('option', { name: /Fixture Focus A/ })).toBeNull()
  fireEvent.change(currentSearch(), { target: { value: '' } })
  await announced('Fixture Focus A')

  fireEvent.pointerMove(model('Fixture Focus B'))
  await announced('Fixture Focus B')
  expect(model('Fixture Focus A').getAttribute('aria-current')).toBe('true')
  fireEvent.click(model('Fixture Focus B'))
  expect(model('Fixture Focus B').getAttribute('aria-current')).toBe('true')
  expect(onPick).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Apply' }))
  expect(onPick.mock.lastCall?.[0]?.choices.model).toBe('fixture-focus-b')
  await waitFor(() => expect(screen.queryByRole('combobox')).toBeNull())
  open()
  await announced('Fixture Focus B')
  expect(model('Fixture Focus B').getAttribute('aria-current')).toBe('true')
})

it('checks Chat default until a model is staged, then checks only that model', async () => {
  vi.mocked(callStructuredAgentModelCatalog).mockResolvedValue(
    listing(['first', 'First model'], ['second', 'Second model'])
  )
  fixtureAccount('synthetic-chat-default')
  function Picker() {
    const [value, setValue] = useState<AgentPickerDraft>()
    return (
      <TooltipProvider>
        <AgentLaunchPicker
          model={fixtureModel(local)}
          agent="codex"
          selectAgentOnTab
          uncommittedAgent={!value}
          choices={[
            {
              id: 'chat-default',
              label: 'Chat default',
              leading: true,
              checked: !value,
              onSelect: () => setValue(undefined)
            }
          ]}
          value={value}
          onPick={(_, draft) => setValue(draft)}
        />
      </TooltipProvider>
    )
  }
  render(<Picker />)
  const open = () =>
    fireEvent.pointerDown(screen.getByRole('button', { name: /Select agent/ }), { button: 0 })
  const checked = (name?: string) => {
    expect(screen.getByRole('menuitemcheckbox').getAttribute('aria-checked')).toBe(String(!name))
    expect(
      [...document.querySelectorAll('[role="option"][data-current="true"]')].map(
        (row) => row.textContent
      )
    ).toEqual(name ? [name] : [])
  }
  open()
  const first = await screen.findByRole('option', { name: 'First model' })
  checked()
  fireEvent.click(first)
  checked('First model')
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'Second model' } })
  fireEvent.click(screen.getByRole('option', { name: /Second model/ }))
  checked('Second model')
  fireEvent.click(screen.getByRole('button', { name: 'Apply' }))
  await waitFor(() => expect(screen.queryByRole('combobox')).toBeNull())
  open()
  await screen.findByRole('option', { name: 'Second model' })
  checked('Second model')
  fireEvent.click(screen.getByRole('menuitemcheckbox'))
  await waitFor(() => expect(screen.queryByRole('combobox')).toBeNull())
  open()
  await screen.findByRole('option', { name: 'First model' })
  checked()
})
