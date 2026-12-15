// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store'
import { forgetHostModelCatalogSnapshots } from '@/runtime/native-chat/model-catalogs/host-model-catalog-snapshots'
import { callStructuredAgentModelCatalog } from '@/runtime/native-chat/requests/structured-agent-model-catalog-call'
import type { AgentSessionModelCatalogResult } from '../../../../../../../shared/agent-session/agent-session-wire'
import { getDefaultSettings } from '../../../../../../../shared/knotport-profiles/constants'
import type { RuntimeClientTarget } from '../../../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { useStructuredAgentSessionOptions } from '../structured/use-structured-agent-session-options'
import { getAgentSessionOptionLaunchCatalog } from '../../../../../../../shared/agent-session/options/agent-session-option-catalog'
import {
  applyStructuredAgentSessionModelCatalog,
  commitStructuredAgentSessionOptionValues,
  createStructuredAgentSessionOptionState
} from '../../../../../../../shared/agent-session/options/structured-agent-session-options'
import { structuredAgentSessionShownSnapshot } from '../../../../../../../shared/agent-session/options/view/structured-agent-session-option-view'
import type { SessionOptionValue } from '../../../../../../../shared/native-chat/input/native-chat-session-options'
import { NativeChatSessionOptionPickers } from './NativeChatSessionOptionPickers'

vi.mock('@/runtime/native-chat/requests/structured-agent-model-catalog-call', () => ({
  callStructuredAgentModelCatalog: vi.fn(),
  targetCanWaitForModelCatalogCompletion: () => true
}))
vi.mock('@/runtime/native-chat/requests/structured-agent-session-call', () => ({
  callStructuredAgentSession: async (_target: unknown, method: string) => {
    if (method === 'agentSession.options') {
      return { models: [], current: { model: 'fixture-selected', effort: 'low' } }
    }
    return {}
  }
}))
vi.mock(
  '@/runtime/native-chat/host-capabilities/structured-agent-session-host-capability',
  async (actual) => ({
    ...(await actual<Record<string, unknown>>()),
    useStructuredAgentSessionHostCapability: () => true,
    useStructuredAgentSessionHostCapabilityState: (target: RuntimeClientTarget | null) =>
      target?.kind === 'local' ? 'supported' : 'unknown',
    useStructuredAgentSessionOwnPermissionState: () => 'supported'
  })
)
vi.mock('../../../host-access/native-chat-cli-update', () => ({
  useNativeChatCliUpdate: () => null
}))

const local = { kind: 'local' } satisfies RuntimeClientTarget
const paired = {
  kind: 'environment',
  environmentId: 'fixture-composer-host'
} satisfies RuntimeClientTarget
const originalSettings = useAppStore.getState().settings
const reads: {
  target: RuntimeClientTarget
  params: Record<string, unknown>
  signal: AbortSignal | undefined
  result: PromiseWithResolvers<AgentSessionModelCatalogResult>
}[] = []

afterEach(async () => {
  cleanup()
  await act(async () => {
    for (const { result } of reads.splice(0)) {
      result.resolve({ origin: 'unknown' })
    }
  })
  useAppStore.setState({ settings: originalSettings })
  forgetHostModelCatalogSnapshots(local)
  forgetHostModelCatalogSnapshots(paired)
  vi.clearAllMocks()
})

function fixtureAccount(id: string) {
  useAppStore.setState({
    settings: {
      ...getDefaultSettings('/fixture'),
      activeCodexManagedAccountId: id,
      activeCodexManagedAccountIdsByRuntime: { host: id, wsl: {} }
    }
  })
}

function listing(label: string): AgentSessionModelCatalogResult {
  return {
    origin: 'probe',
    fetchedAt: 1,
    verified: true,
    models: [
      {
        id: 'fixture-selected',
        label: 'Fixture Selected',
        isDefault: true,
        efforts: [
          { value: 'low', label: 'Low' },
          { value: 'high', label: 'High' }
        ]
      },
      { id: label.toLowerCase().replaceAll(' ', '-'), label, isDefault: false, efforts: [] }
    ]
  }
}

function ComposerPicker({ target }: { target: RuntimeClientTarget }) {
  const { optionSurface, optionSnapshot } = useStructuredAgentSessionOptions({
    agent: 'codex',
    sessionId: 'fixture-existing-chat',
    target,
    transportEnabled: true,
    isVisible: true,
    providerVisible: true,
    hasTurn: true,
    fence: 1,
    turnId: null,
    unloadedTurnRevisions: undefined,
    mutate: async () => null
  })
  return (
    <TooltipProvider>
      <NativeChatSessionOptionPickers
        surface={optionSurface}
        snapshot={optionSnapshot}
        isWorking={false}
      />
    </TooltipProvider>
  )
}

it('recovers failed composer refreshes and rejects late catalogs from the previous account and host', async () => {
  vi.mocked(callStructuredAgentModelCatalog).mockImplementation((target, params, signal) => {
    const result = Promise.withResolvers<AgentSessionModelCatalogResult>()
    reads.push({ target, params, signal, result })
    return result.promise
  })
  fixtureAccount('synthetic-account-a')
  const { rerender } = render(<ComposerPicker target={local} />)
  let consumed = 0
  const nextReads = async () => {
    await waitFor(() => expect(reads.length).toBeGreaterThan(consumed))
    const next = reads.slice(consumed)
    consumed = reads.length
    return next
  }
  const answer = (pending: typeof reads, catalog: AgentSessionModelCatalogResult) =>
    act(async () => {
      for (const { result } of pending) {
        result.resolve(catalog)
      }
    })
  const trigger = () => screen.getByRole('button', { name: /Fixture Selected/ })
  const open = () => fireEvent.click(trigger())
  const close = async () => {
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('combobox')).toBeNull())
  }
  const selected = () => document.querySelector('[cmdk-item][aria-current="true"]')?.textContent

  const initial = await nextReads()
  expect(initial).toContainEqual(
    expect.objectContaining({
      target: local,
      params: { agent: 'codex', sessionId: 'fixture-existing-chat' }
    })
  )
  await answer(initial, listing('Fixture Account A'))
  open()
  const failed = await nextReads()
  await act(async () => {
    for (const { result } of failed) {
      result.reject(new Error('synthetic catalog refresh failure'))
    }
  })
  expect(screen.getByText('Fixture Account A')).toBeDefined()
  expect(selected()).toBe('Fixture Selected')
  expect(screen.getByRole('radio', { name: 'Low', checked: true })).toBeDefined()

  await close()
  open()
  await answer(await nextReads(), listing('Fixture Recovered A'))
  expect(await screen.findByText('Fixture Recovered A')).toBeDefined()
  expect(selected()).toBe('Fixture Selected')

  await close()
  open()
  await answer(await nextReads(), { origin: 'unknown', listingInProgress: true })
  const accountA = await nextReads()
  const wait = accountA.find(({ params }) => params.waitForListing === true)
  expect(wait?.signal?.aborted).toBe(false)
  await act(async () => fixtureAccount('synthetic-account-b'))
  const accountB = await nextReads()
  expect(wait?.signal?.aborted).toBe(true)
  expect(screen.queryByText('Fixture Recovered A')).toBeNull()
  await answer(accountB, listing('Fixture Account B'))
  await answer(accountA, listing('Fixture Late Account A'))
  expect(screen.getByText('Fixture Account B')).toBeDefined()
  expect(screen.queryByText('Fixture Late Account A')).toBeNull()
  expect(selected()).toBe('Fixture Selected')

  await close()
  open()
  const localRefresh = await nextReads()
  rerender(<ComposerPicker target={paired} />)
  const pairedReads = await nextReads()
  expect(pairedReads.at(-1)?.target).toEqual(paired)
  expect(screen.queryByText('Fixture Account B')).toBeNull()
  await answer(pairedReads, listing('Fixture Paired Host'))
  await answer(localRefresh, listing('Fixture Late Local Host'))
  expect(screen.getByText('Fixture Paired Host')).toBeDefined()
  expect(screen.queryByText('Fixture Late Local Host')).toBeNull()
})

it('drops unsupported Fast and effort from the mounted composer after verified refresh', async () => {
  const seed = getAgentSessionOptionLaunchCatalog('codex')!
  const saved = commitStructuredAgentSessionOptionValues(
    createStructuredAgentSessionOptionState('codex', seed),
    { model: 'fixture-selected', effort: 'high', serviceTier: 'priority' }
  )
  function projectedCatalog(reduced: boolean): AgentSessionModelCatalogResult {
    return {
      origin: 'probe',
      fetchedAt: 1,
      verified: true,
      models: [
        {
          id: 'fixture-selected',
          label: 'Fixture Selected',
          isDefault: true,
          serviceTiers: reduced ? [] : [{ value: 'priority', label: 'Fast' }],
          supportsFastMode: !reduced,
          efforts: [
            { value: 'low', label: 'Low' },
            reduced ? { value: 'medium', label: 'Medium' } : { value: 'high', label: 'High' }
          ]
        }
      ]
    }
  }
  const snapshotFor = (reduced: boolean, effort?: string) => {
    const applied = applyStructuredAgentSessionModelCatalog(
      saved,
      seed,
      projectedCatalog(reduced),
      {
        newLaunch: false,
        coherentCatalog: true
      }
    )
    return structuredAgentSessionShownSnapshot(
      effort ? commitStructuredAgentSessionOptionValues(applied, { effort }) : applied
    )
  }
  const setOption = vi.fn(async (_id: string, value: SessionOptionValue) => ({
    snapshot: snapshotFor(true, String(value))
  }))
  const picker = (reduced: boolean, effort?: string) => {
    const snapshot = snapshotFor(reduced, effort)
    return (
      <TooltipProvider>
        <NativeChatSessionOptionPickers
          surface={{
            getSnapshot: () => snapshot,
            setOption,
            invokeAction: async () => ({ snapshot }),
            subscribe: () => () => {}
          }}
          snapshot={snapshot}
          isWorking={false}
        />
      </TooltipProvider>
    )
  }
  const { rerender } = render(picker(false))
  const trigger = () => screen.getByRole('button', { name: /Fixture Selected/ })
  fireEvent.click(trigger())
  expect(screen.getByRole('button', { name: 'Fast', pressed: true })).toBeDefined()
  expect(screen.getByRole('radio', { name: 'High', checked: true })).toBeDefined()

  rerender(picker(true))
  expect(screen.queryByRole('button', { name: 'Fast' })).toBeNull()
  expect(screen.queryByRole('radio', { name: 'High' })).toBeNull()
  expect(trigger().getAttribute('aria-label')).not.toMatch(/High|Fast/)
  expect(saved.record.values.effort?.value).toBe('high')

  fireEvent.click(screen.getByRole('radio', { name: 'Low' }))
  fireEvent.click(screen.getByRole('button', { name: 'Apply' }))
  expect(setOption).toHaveBeenCalledWith('effort', 'low')
  await waitFor(() => expect(screen.queryByRole('combobox')).toBeNull())
  rerender(picker(true, 'low'))
  fireEvent.click(trigger())
  expect(screen.getByRole('radio', { name: 'Low', checked: true })).toBeDefined()
})
