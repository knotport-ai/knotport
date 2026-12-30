// @vitest-environment happy-dom
import { afterEach, it, expect, vi } from 'vitest'
import { act, render, fireEvent, cleanup } from '@testing-library/react'
import { makeTestBot } from '../../../../shared/bots/bot.test-fixture'
import type { ConfirmationDialogOptions } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import {
  beginListening,
  appendListening,
  commitListening,
  useListening,
  useListeningLevel,
  updateListeningThread,
  changeListening
} from './listening-store'
import { TooltipProvider } from '@/components/ui/tooltip'
import { ListeningStrip } from './ListeningStrip'
import { ListeningChatContext, ListeningMessage, ListeningReview } from './ListeningChat'
const task = vi.hoisted(() => ({ add: vi.fn(), open: vi.fn(), catalog: vi.fn() }))
vi.mock('@/lib/bot-catalog', () => ({ useBots: task.catalog }))
vi.mock('@/lib/bot-hosts', () => ({ callBotRpc: task.add }))
vi.mock('../bots/bot-session-open', () => ({ openBotSession: task.open }))
vi.mock('../bots/bot-presentation', () => ({ botAgentLabel: (agent: string) => agent }))
import type { NativeChatComposerHandle } from '../native-chat/composer/native-chat-composer-types'

const notify = vi.hoisted(() => vi.fn())
vi.mock('sonner', () => ({ toast: { success: notify, info: vi.fn(), error: vi.fn() } }))
const confirm = vi.hoisted(() => vi.fn<(options: ConfirmationDialogOptions) => Promise<boolean>>())
vi.mock('@/components/dismiss/confirmation/confirmation-dialog-context', () => ({
  useConfirmationDialog: () => confirm
}))
const sidebar = vi.hoisted(() => ({
  setRightSidebarTab: vi.fn(),
  setRightSidebarOpen: vi.fn(),
  dictationState: 'idle',
  settings: { voice: { enabled: true } }
}))
vi.mock('@/store', () => ({ useAppStore: { getState: () => sidebar } }))
vi.mock('@/components/bots/bot-workspace', () => ({ useBotForWorkspace: () => null }))
vi.mock('@/components/bots/items/bot-item-open', () => ({ openBotItem: vi.fn() }))
vi.mock('@/lib/agent-session/open/bot-link-item-target', () => ({
  useRevealedBotItemUid: () => null
}))
vi.mock('@/i18n/use-translate', () => ({ useTranslate: () => (_: string, text: string) => text }))
vi.mock('../bots/BotAvatar', () => ({ BotAvatar: () => null }))
vi.mock('../native-chat/messages/actions/NativeChatAgentControls', () => ({
  NativeChatAgentControls: ({ action }: { action: React.ReactNode }) => action
}))
vi.mock('../native-chat/media/visuals/native-chat-visual-owner', () => ({
  useNativeChatVisualOwner: () => null
}))
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  vi.unstubAllGlobals()
  useListening.setState({ active: null, threads: {}, sequence: 0 })
})
it('opens the real decision row into a private scope edit and only appends to the draft', () => {
  const bot = makeTestBot({ id: 'demo', name: 'Demo' })
  task.catalog.mockReturnValue([bot])
  const undo = vi.fn(() => true)
  const appendReversible = vi.fn(() => undo)
  const submit = vi.fn()
  const composer = {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: The composer test exercises only appendReversible and focus.
    current: { appendReversible, submit, focus: vi.fn() } as unknown as NativeChatComposerHandle
  }
  const id = 'demo-chat'
  beginListening({
    bot,
    id,
    source: 'Demo',
    ai: null,
    bundle: 'com.example.app',
    mic: false,
    generation: 0
  })
  const run = useListening.getState().active!.run
  appendListening(run)
  appendListening(run, { reason: 'Follow-up', draft: 'When?', task: 'Original task' })
  const row = useListening.getState().threads[id]!.rows.at(-1)!
  const context = Object.freeze({ id, composer })
  const page = render(
    <ListeningChatContext.Provider value={context}>
      <ListeningMessage id={row.message.id} scrollToTop={vi.fn()} />
      <ListeningReview bot={bot} />
    </ListeningChatContext.Provider>
  )
  expect(page.getByText('Delegate')).toBeTruthy()
  expect(sidebar.setRightSidebarTab).not.toHaveBeenCalled()
  fireEvent.change(page.getByRole('textbox'), { target: { value: 'Edited task' } })
  fireEvent.click(page.getByText('Draft task'))
  expect(appendReversible).toHaveBeenCalledWith(expect.stringContaining('Edited task'))
  expect(submit).not.toHaveBeenCalled()
  expect(page.queryByRole('textbox')).toBeNull()
  expect(page.queryByText('Decision needed')).toBeNull()
  expect(page.getByText('Task drafted · Edit scope')).toBeTruthy()
  const action = notify.mock.calls[0]![1].action
  expect(action.label).toBe('Undo')
  act(() => action.onClick())
  expect(undo).toHaveBeenCalledOnce()
  expect(page.getByText('Delegate')).toBeTruthy()
  expect(submit).not.toHaveBeenCalled()
})

it.each(['screen', 'microphone'] as const)(
  'opens the %s privacy pane from a stopped chat',
  (settings) => {
    const openSettings = vi.fn(async () => {})
    vi.stubGlobal('api', { developerPermissions: { openSettings } })
    const id = 'room'
    beginListening({
      bot: makeTestBot({ id }),
      id,
      source: 'Record all',
      mic: true,
      bundle: ':record-all:',
      generation: 0,
      ai: null
    })
    changeListening(id, 'stop')
    updateListeningThread(id, (thread) => ({ ...thread, failure: 'Check permission', settings }))
    const page = render(
      <TooltipProvider>
        <ListeningStrip id={id} />
      </TooltipProvider>
    )
    fireEvent.click(page.getByRole('button', { name: 'Listening issue' }))
    fireEvent.click(page.getByRole('button', { name: 'Open System Settings' }))
    expect(openSettings).toHaveBeenCalledWith({ id: settings })
    expect(page.getByRole('button', { name: 'Restart listening' })).toBeTruthy()
  }
)

it.each(['manual', 'error'])(
  'restarts the same chat after a %s stop only with fresh consent',
  async (stop) => {
    const id = 'room'
    const bundle = 'com.example.player'
    const sources = vi.fn(async () => ({ generation: 3, sources: [{ bundle, name: 'Player' }] }))
    const localOnly = stop === 'manual'
    const selected = localOnly ? 'Gemini 4 Neon' : null
    vi.stubGlobal('api', {
      speech: {
        listening: { sources, models: async () => ({ models: [selected ?? 'Provider'], selected }) }
      }
    })
    beginListening({
      bot: makeTestBot({ id }),
      id,
      bundle,
      mic: true,
      source: 'Player',
      generation: 2,
      ai: localOnly ? null : 'Provider'
    })
    const first = useListening.getState().active!.run
    appendListening(first)
    appendListening(first, { reason: 'Question', draft: 'When?' })
    changeListening(id, 'stop')
    if (stop === 'error') {
      updateListeningThread(id, (thread) => ({
        ...thread,
        failure: 'Check permission',
        settings: 'screen'
      }))
    }
    const [tip] = useListening.getState().threads[id]!.rows
    const context = Object.freeze({ id, composer: { current: null } })
    const page = render(
      <ListeningChatContext.Provider value={context}>
        <TooltipProvider>
          <ListeningStrip id={id} />
        </TooltipProvider>
        <ListeningMessage id={tip!.message.id} scrollToTop={vi.fn()} />
      </ListeningChatContext.Provider>
    )
    const restart = page.getByRole('button', { name: 'Restart listening' })
    confirm.mockResolvedValueOnce(false)
    await act(async () => {
      fireEvent.click(restart)
    })
    expect(useListening.getState().active).toBeNull()
    expect(page.getByText('Stopped')).toBeTruthy()
    const dialog = render(<>{confirm.mock.calls.at(-1)![0].details}</>)
    expect(dialog.getByLabelText('Audio source')).toHaveProperty('value', bundle)
    expect(dialog.getByLabelText('Include the microphone')).toHaveProperty('checked', true)
    expect(dialog.getByLabelText(/Send recent transcript/)).toHaveProperty('checked', false)
    // Keep local-only restarts local, and never substitute an arbitrary provider for a missing default.
    expect(dialog.getByLabelText(/Suggestion model/)).toHaveProperty('value', selected ?? '')
    expect(dialog.getByLabelText(/Send recent transcript/)).toHaveProperty('disabled', !selected)
    dialog.unmount()
    confirm.mockResolvedValueOnce(true)
    await act(async () => {
      fireEvent.click(restart)
    })
    const { active, threads, sequence } = useListening.getState()
    expect(active).toMatchObject({
      id,
      bundle,
      mic: true,
      generation: 3,
      ai: null,
      phase: 'starting'
    })
    expect(active!.run).not.toBe(first)
    expect(sequence).toBe(1)
    expect(threads[id]!.rows[0]?.message).toEqual(tip!.message)
    expect(page.queryByText('Check permission')).toBeNull()
    expect(page.queryByText('Open System Settings')).toBeNull()
    expect(page.queryByRole('button', { name: 'Restart listening' })).toBeNull()
    const startup = {
      label: 'Downloading local speech models',
      detail: '42% · 105 / 250 MB',
      percent: 42
    }
    act(() => useListening.setState({ active: { ...active!, startup } }))
    expect(page.getByRole('progressbar', { name: startup.label })).toHaveProperty('value', 42)
    expect(page.getByText(startup.detail)).toBeTruthy()
    act(() => appendListening(active!.run))
    expect(page.queryByRole('progressbar')).toBeNull()
    expect(page.getByText('Waiting for speech')).toBeTruthy()
    const wave = page.getByText('Listening').parentElement!.querySelector('svg')!
    expect(wave.querySelectorAll('rect')).toHaveLength(8)
    act(() => useListeningLevel.setState({ run: active!.run, level: 1, hearing: true }))
    expect(wave.style.getPropertyValue('--amplitude')).toBe('1')
    expect(page.getByText('Hearing audio…')).toBeTruthy()
    act(() =>
      useListening.setState({
        active: { ...useListening.getState().active!, preview: 'Hello there' }
      })
    )
    expect(page.getByText('Hello there')).toBeTruthy()
    act(() => changeListening(id, 'pause'))
    expect(page.queryByText('Hello there')).toBeNull()
    expect(page.queryByText('Hearing audio…')).toBeNull()
    expect(page.queryByRole('button', { name: 'Restart listening' })).toBeNull()
  }
)

it('keeps healthy room capture free of permission actions, toggles Float and opens the transcript after Stop', async () => {
  const transcript = vi.fn(async () => '[12:00] Remote: Nice weather.')
  vi.stubGlobal('api', { speech: { listening: { transcript, onReset: () => vi.fn() } } })
  const id = 'room'
  beginListening({
    bot: makeTestBot({ id }),
    id,
    source: 'Record all',
    mic: true,
    bundle: ':record-all:',
    generation: 0,
    ai: null
  })
  appendListening(useListening.getState().active!.run)
  const active = useListening.getState().active!
  useListening.setState({
    active: { ...active, status: 'Room microphone on. Waiting for system audio…' }
  })
  const page = render(
    <TooltipProvider>
      <ListeningStrip id={id} />
    </TooltipProvider>
  )
  expect(page.getByText(/Room microphone on/)).toBeTruthy()
  expect(page.queryByText('Open System Settings')).toBeNull()
  const toggle = page.getByRole('button', { name: 'Float' })
  fireEvent.click(toggle)
  expect(toggle.getAttribute('aria-pressed')).toBe('true')
  fireEvent.click(toggle)
  expect(toggle.getAttribute('aria-pressed')).toBe('false')
  act(() =>
    useListening.setState({
      active: { ...active, status: 'System audio access denied.', settings: 'screen' }
    })
  )
  fireEvent.click(page.getByRole('button', { name: 'Listening issue' }))
  expect(page.getByText('Open System Settings')).toBeTruthy()
  act(() => changeListening(id, 'stop'))
  expect(page.getByRole('button', { name: 'Float' })).toHaveProperty('disabled', true)
  fireEvent.click(page.getByRole('button', { name: 'Transcript' }))
  expect(transcript).toHaveBeenCalledWith(id, 'read')
  expect(await page.findByText(/Nice weather/)).toBeTruthy()
})

it.each([
  { source: 'Record all', bundle: ':record-all:', ai: 'Gemini 4 Neon' },
  { source: 'Record all', bundle: ':record-all:', ai: null },
  { source: 'Safari', bundle: 'com.apple.Safari', ai: 'Gemini 4 Neon' }
])(
  'switches between speech and $source metadata for $ai in one slot without a native tooltip',
  ({ source, bundle, ai }) => {
    const id = 'room'
    beginListening({
      bot: makeTestBot({ id, name: 'Superagent' }),
      id,
      ai,
      mic: true,
      source,
      bundle,
      generation: 0
    })
    appendListening(useListening.getState().active!.run)
    const active = useListening.getState().active!
    useListening.setState({ active: { ...active, preview: 'Hello there' } })
    const page = render(
      <TooltipProvider>
        <ListeningStrip id={id} />
      </TooltipProvider>
    )
    const capsule = page.getByRole('region', { name: 'Listening controls' })
    const caption = page.getByText('Hello there')
    expect(caption.classList.contains('truncate')).toBe(true)
    fireEvent.click(page.getByRole('button', { name: 'Show source and model' }))
    expect(page.getByText(`${source} · ${ai ?? 'On device'}`)).toBe(caption)
    expect(capsule.querySelector('[title]')).toBeNull()
    fireEvent.click(page.getByRole('button', { name: 'Show live caption' }))
    expect(page.getByText('Hello there')).toBe(caption)
    fireEvent.click(page.getByRole('button', { name: 'Pause listening' }))
    expect(page.getByText(`${source} · ${ai ?? 'On device'}`)).toBe(caption)
    fireEvent.click(page.getByRole('button', { name: 'Resume listening' }))
    act(() =>
      useListening.setState({
        active: { ...active, preview: 'Hello there', stage: ai ? 'unavailable' : undefined }
      })
    )
    if (ai) {
      expect(page.getByRole('button', { name: 'Retry' })).toBeTruthy()
    }
    expect(page.getByText(ai ? 'Evaluation unavailable' : 'Hello there')).toBe(caption)
    expect(useListening.getState().threads[id]!.rows).toEqual([])
  }
)

it.each([false, true])(
  'delegates the reviewed scope only on click and opens the new task (switch Bot: %s)',
  async (switchBot) => {
    const id = 'owner-chat'
    const bot = makeTestBot({ id: 'owner', name: 'Superagent', agent: 'codex' })
    const other = makeTestBot({
      id: 'other',
      name: 'Editor',
      agent: 'antigravity',
      launch: { model: 'gemini-4-neon' }
    })
    const target = switchBot ? other : bot
    task.catalog.mockReturnValue([other, bot, makeTestBot({ id: 'paused', paused: true })])
    const submit = vi.fn()
    const appendReversible = vi.fn()
    const context = Object.freeze({
      id,
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: These spies cover both possible composer mutations.
      composer: { current: { submit, appendReversible } as unknown as NativeChatComposerHandle }
    })
    beginListening({
      id,
      bot,
      source: 'Record all',
      bundle: ':record-all:',
      generation: 0,
      mic: true,
      ai: 'Gemini 4 Neon'
    })
    const run = useListening.getState().active!.run
    appendListening(run)
    appendListening(run, { reason: 'New idea', draft: 'Raw draft', task: 'Proposed task' })
    const rowId = useListening.getState().threads[id]!.rows.at(-1)!.message.id
    const page = render(
      <ListeningChatContext.Provider value={context}>
        <ListeningMessage id={rowId} scrollToTop={vi.fn()} />
        <ListeningReview bot={bot} />
      </ListeningChatContext.Provider>
    )
    expect(page.getByText('New idea')).toBeTruthy()
    expect(page.queryByText('Raw draft')).toBeNull()
    expect(page.getByRole('textbox')).toHaveProperty('value', 'Proposed task')
    const scope = page.getByRole('textbox')
    fireEvent.change(scope, { target: { value: '  ' } })
    expect(page.getByRole('button', { name: 'Delegate' })).toHaveProperty('disabled', true)
    fireEvent.change(scope, { target: { value: 'Compare worker permissions' } })
    const picker = page.getByRole('combobox', { name: 'Task Bot' })
    expect(picker).toHaveProperty('value', bot.id)
    expect(page.getAllByRole('option')).toHaveLength(2)
    if (switchBot) {
      fireEvent.change(picker, { target: { value: other.id } })
    }
    expect(task.add).not.toHaveBeenCalled()
    task.add.mockRejectedValueOnce(new Error('Offline'))
    await act(async () => {
      fireEvent.click(page.getByText('Delegate'))
    })
    expect(scope).toHaveProperty('value', 'Compare worker permissions')
    expect(picker).toHaveProperty('value', target.id)
    let finish!: () => void
    task.add.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = () => resolve({ item: { chat: { id: 'task-chat' } } })
      })
    )
    fireEvent.click(page.getByText('Delegate'))
    expect(page.queryByRole('combobox')).toBeNull()
    expect(page.getByText('Delegating…')).toBeTruthy()
    expect(page.queryByRole('button', { name: 'Delegate' })).toBeNull()
    expect(task.add).toHaveBeenCalledTimes(2)
    expect(task.add).toHaveBeenLastCalledWith(target, 'bots.items.add', {
      callerSessionId: id,
      forBot: target.id,
      chat: 'new',
      listeningModel: 'Gemini 4 Neon',
      listeningReview: { intentId: rowId, reviewedScopeVersion: 1 },
      status: 'working',
      title: 'Compare worker permissions',
      description:
        'Prepare this follow-up for my review. Do not send anything externally.\nCompare worker permissions',
      doneMeans: expect.stringContaining('brief, conversational takeaway')
    })
    await act(async () => finish())
    expect(page.queryByRole('textbox')).toBeNull()
    expect(task.open).not.toHaveBeenCalled()
    expect(useListening.getState().active).toMatchObject({ id, run, ai: 'Gemini 4 Neon' })
    fireEvent.click(page.getByText(`Open task · ${target.name}`))
    expect(task.open).toHaveBeenCalledExactlyOnceWith(target, 'task-chat')
    expect(submit).not.toHaveBeenCalled()
    expect(appendReversible).not.toHaveBeenCalled()
  }
)

it('appends a clarification without replacing the original assistant message', () => {
  beginListening({
    id: 'chat',
    bot: makeTestBot(),
    bundle: 'demo',
    mic: false,
    ai: 'test',
    generation: 0,
    source: 'Demo'
  })
  const run = useListening.getState().active!.run
  appendListening(run)
  appendListening(run, { reason: 'First answer', draft: '', direct: true })
  const first = useListening.getState().threads.chat!.rows[0]!
  appendListening(run, { reason: 'Clarification', draft: '', direct: true }, first.message.id)
  const rows = useListening.getState().threads.chat!.rows
  expect(rows.map((row) => row.text)).toEqual(['First answer', 'Clarification'])
  expect(rows[0]).toBe(first)
})

it('keeps owner edits private when the goal is refined and closes the withdrawn review', () => {
  const id = 'chat'
  const bot = makeTestBot({ id: 'owner' })
  task.catalog.mockReturnValue([bot])
  beginListening({
    id,
    bot,
    bundle: 'demo',
    mic: false,
    generation: 0,
    ai: 'chosen',
    source: 'Demo'
  })
  const run = useListening.getState().active!.run
  appendListening(run)
  const tip = { reason: 'Compare options', draft: 'Compare', task: 'Compare the two options' }
  commitListening(run, { intentId: 'goal', version: 1, action: 'propose', tip })
  const row = useListening.getState().threads.chat!.rows[0]!
  const context = Object.freeze({ id, composer: { current: null } })
  const page = render(
    <ListeningChatContext.Provider value={context}>
      <ListeningMessage id={row.message.id} scrollToTop={vi.fn()} />
      <ListeningReview bot={bot} />
    </ListeningChatContext.Provider>
  )
  expect(page.getByRole('textbox')).toHaveProperty('value', tip.task)
  expect(page.getByRole('button', { name: 'Delegate' })).toBeTruthy()
  fireEvent.change(page.getByRole('textbox'), { target: { value: 'Keep this scope' } })
  act(() =>
    commitListening(run, {
      intentId: 'goal',
      version: 2,
      action: 'refine',
      tip: { ...tip, task: 'Include costs' }
    })
  )
  const rows = useListening.getState().threads.chat!.rows
  page.rerender(
    <ListeningChatContext.Provider value={context}>
      {rows.map((entry) => (
        <ListeningMessage key={entry.message.id} id={entry.message.id} scrollToTop={vi.fn()} />
      ))}
    </ListeningChatContext.Provider>
  )
  expect(page.getByRole('textbox')).toHaveProperty('value', 'Keep this scope')
  act(() => commitListening(run, { intentId: 'goal', version: 3, action: 'cancel-proposal' }))
  expect(page.queryByRole('textbox')).toBeNull()
  expect(task.add).not.toHaveBeenCalled()
  expect(useListening.getState().threads.chat!.rows[0]!.message).toBe(row.message)
})
