// @vitest-environment happy-dom
import { recordAllSource, type ListeningBridge } from '../../../../shared/speech/listening'
import { act, render, fireEvent, cleanup } from '@testing-library/react'
import { afterEach, it, expect, vi } from 'vitest'
import ListeningController from './ListeningController'
import { ListeningMenuItem } from './ListeningMenuItem'
import { useListening } from './listening-store'
import { makeTestBot } from '../../../../shared/bots/bot.test-fixture'

const deps = vi.hoisted(() => ({
  bot: {
    id: 'example',
    hostId: 'local',
    agent: 'codex',
    name: 'Demo',
    folderWorkspaceId: 'test'
  } as const,
  confirm: vi.fn(async (_options: { details: React.ReactNode }) => false),
  start: vi.fn(async () => 'session'),
  rename: vi.fn(async () => 'Listening'),
  open: vi.fn(async () => true),
  reopen: vi.fn()
}))
vi.mock('@/components/dismiss/confirmation/confirmation-dialog-context', () => ({
  useConfirmationDialog: () => deps.confirm
}))
vi.mock('@/components/ui/context-menu', () => ({
  ContextMenuItem: ({
    onSelect,
    children
  }: {
    onSelect: () => void
    children: React.ReactNode
  }) => <button onClick={onSelect}>{children}</button>
}))
vi.mock('@/components/ui/dropdown-menu', () => ({
  DropdownMenuItem: ({
    onSelect,
    children
  }: {
    onSelect: () => void
    children: React.ReactNode
  }) => <button onClick={onSelect}>{children}</button>
}))
vi.mock('@/lib/bot-catalog', () => ({ startBotSession: deps.start, useBots: () => [deps.bot] }))
vi.mock('@/lib/agent-session/naming/knotport-chat-rename', () => ({
  renameKnotportBotChat: deps.rename
}))
vi.mock('@/store', () => ({
  useAppStore: Object.assign(() => true, {
    getState: () => ({
      dictationState: 'idle',
      settings: { voice: { enabled: true, sttModel: 'local' } }
    })
  })
}))
vi.mock('../bots/bot-session-open', () => ({
  openBotChatTab: deps.open,
  openBotSession: deps.reopen
}))
vi.mock('../bots/use-worktree-bot', () => ({ pickDefaultBot: () => deps.bot }))
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  useListening.setState({ active: null, threads: {}, sequence: 0 })
})
it('cancels without creating a chat and only opens a single local chat after consent', async () => {
  const speech = {
    listening: {
      sources: async () => ({
        generation: 0,
        sources: [{ bundle: 'com.example.app', name: 'Example' }]
      }),
      models: vi.fn(async () => ({
        models: ['Gemini 4 Neon', 'Codex · gpt-5.6-sol', 'sample provider'],
        selected: 'Codex · gpt-5.6-sol'
      }))
    },
    getCatalog: async () => [{ id: 'local', provider: 'local' }],
    getModelStates: async () => [{ id: 'local', status: 'ready' }]
  }
  vi.stubGlobal('api', { speech })
  const menu = render(<ListeningMenuItem />)
  const click = async (label: string): Promise<void> => {
    await act(async () => {
      fireEvent.click(menu.getByText(label))
    })
  }
  await click('New Listening Copilot')
  expect(speech.listening.models).toHaveBeenCalledWith(deps.bot.id)
  expect(deps.start).not.toHaveBeenCalled()
  expect(useListening.getState().active).toBeNull()
  deps.confirm.mockImplementation(async ({ details }) => {
    const dialog = render(<>{details}</>)
    expect(dialog.getByLabelText('Include the microphone')).toHaveProperty('checked', false)
    expect(dialog.getByText(/room speech.*memory.*Uncheck for On device/)).toBeTruthy()
    expect(
      dialog.getByLabelText('Send recent transcript text to Codex · gpt-5.6-sol')
    ).toHaveProperty('checked', true)
    fireEvent.change(dialog.getByLabelText('Audio source'), {
      target: { value: 'com.example.app' }
    })
    dialog.unmount()
    return true
  })
  menu.rerender(<ListeningMenuItem bot={makeTestBot(deps.bot)} />)
  await click('New Listening Copilot')
  expect(deps.start).toHaveBeenCalledExactlyOnceWith(expect.objectContaining(deps.bot), {
    fresh: true
  })
  expect(deps.rename).toHaveBeenCalledWith(
    expect.objectContaining({ sessionId: 'session', name: 'Listening' })
  )
  expect(deps.open).toHaveBeenCalledWith(expect.objectContaining(deps.bot), 'session')
  expect(useListening.getState().active).toMatchObject({
    id: 'session',
    ai: 'Codex · gpt-5.6-sol',
    bundle: 'com.example.app',
    mic: false,
    phase: 'starting'
  })
  await click('Open Listening Copilot')
  expect(deps.start).toHaveBeenCalledTimes(1)
  expect(deps.reopen).toHaveBeenCalledWith(expect.objectContaining(deps.bot), 'session')
  deps.confirm.mockResolvedValueOnce(false)
  await click('New Listening Copilot')
  expect(useListening.getState().active?.id).toBe('session')
  deps.confirm.mockImplementationOnce(async ({ details }) => {
    const dialog = render(<>{details}</>)
    fireEvent.change(dialog.getByLabelText('Audio source'), { target: { value: recordAllSource } })
    const models = dialog.getByLabelText(/Suggestion model/)
    expect(models).toHaveProperty('value', 'Codex · gpt-5.6-sol')
    fireEvent.change(models, { target: { value: 'sample provider' } })
    expect(dialog.getByLabelText('Send recent transcript text to sample provider')).toHaveProperty(
      'checked',
      true
    )
    dialog.unmount()
    return true
  })
  deps.start.mockResolvedValueOnce('second')
  await click('New Listening Copilot')
  expect(useListening.getState().active).toMatchObject({
    id: 'second',
    ai: 'sample provider',
    mic: true,
    bundle: recordAllSource
  })
  expect(useListening.getState().threads.session).toBeDefined()
  expect(deps.rename).toHaveBeenLastCalledWith(
    expect.objectContaining({ sessionId: 'second', name: 'Listening 2' })
  )
})

it('requires an explicit Record all selection and forces only its room microphone on', async () => {
  vi.stubGlobal('api', {
    speech: {
      listening: {
        sources: async () => ({
          generation: 0,
          sources: [{ bundle: 'com.example.app', name: 'Example' }]
        }),
        models: async () => ({
          models: ['Claude · haiku', 'Gemini 4 Neon'],
          selected: 'Gemini 4 Neon'
        })
      }
    }
  })
  deps.confirm.mockImplementationOnce(async ({ details }) => {
    const dialog = render(<>{details}</>)
    expect(dialog.getByLabelText(/Suggestion model/)).toHaveProperty('value', 'Gemini 4 Neon')
    expect(dialog.getByLabelText('Send recent transcript text to Gemini 4 Neon')).toHaveProperty(
      'checked',
      true
    )
    const picker = dialog.getByLabelText('Audio source')
    const mic = dialog.getByLabelText('Include the microphone')
    expect(picker).toHaveProperty('value', '')
    fireEvent.change(picker, { target: { value: recordAllSource } })
    expect(mic).toHaveProperty('checked', true)
    expect(mic).toHaveProperty('disabled', true)
    fireEvent.change(picker, { target: { value: 'com.example.app' } })
    expect(mic).toHaveProperty('checked', false)
    fireEvent.change(picker, { target: { value: recordAllSource } })
    dialog.unmount()
    return true
  })
  const menu = render(<ListeningMenuItem />)
  await act(async () => {
    fireEvent.click(menu.getByText('New Listening Copilot'))
  })
  expect(useListening.getState().active).toMatchObject({
    ai: 'Gemini 4 Neon',
    source: 'Record all',
    mic: true,
    bundle: recordAllSource
  })
  expect(useListening.getState().threads.session?.rows).toEqual([])
})

it.each([
  { selected: 'Gemini 4 Neon', optOut: false },
  { selected: 'Codex · gpt-5.6-sol', optOut: false },
  { selected: 'Gemini 4 Neon', optOut: true }
])(
  'routes final room speech from Start with $selected and optOut=$optOut',
  async ({ selected, optOut }) => {
    vi.useFakeTimers()
    let speech!: Parameters<ListeningBridge['onSpeech']>[0]
    const start = vi.fn(async () => {})
    const tip = { reason: '要找之前的文章吗？', draft: '帮我查找以前写过的 alignment 文章。' }
    const history = vi.fn<ListeningBridge['history']>().mockResolvedValue(undefined)
    const listening: Partial<ListeningBridge> = {
      models: async () => ({ models: ['Gemini 4 Neon', 'Codex · gpt-5.6-sol'], selected }),
      sources: async () => ({ generation: 1, sources: [] }),
      onSpeech: (cb) => {
        speech = cb
        return vi.fn()
      },
      onAction: () => vi.fn(),
      onReset: () => vi.fn(),
      widget: async () => {},
      control: async () => {},
      start,
      history
    }
    vi.stubGlobal('api', { speech: { listening } })
    deps.confirm.mockImplementationOnce(async ({ details }) => {
      const dialog = render(<>{details}</>)
      fireEvent.change(dialog.getByLabelText('Audio source'), {
        target: { value: recordAllSource }
      })
      const consent = dialog.getByLabelText(`Send recent transcript text to ${selected}`)
      expect(consent).toHaveProperty('checked', true)
      const preview = dialog.getByLabelText(/Also send unfinished/)
      expect(preview).toHaveProperty('checked', false)
      fireEvent.click(preview)
      if (optOut) {
        fireEvent.click(consent)
        expect(dialog.getByText(/On device uses local rules/)).toBeTruthy()
      }
      dialog.unmount()
      return true
    })
    render(<ListeningController />)
    const menu = render(<ListeningMenuItem />)
    await act(async () => {
      fireEvent.click(menu.getByText('New Listening Copilot'))
    })
    const { run, id } = useListening.getState().active!
    expect(start).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        ai: optOut ? null : selected,
        provisional: !optOut,
        bundle: recordAllSource,
        mic: true,
        run
      })
    )
    const text = '我之前有没有什么跟alignment相关的文章呢？'
    await act(async () => {
      speech(run, { kind: 'live' })
      speech(run, {
        kind: 'utterance',
        speaker: 'unassigned',
        roomMic: true,
        segment: 1,
        revision: 1,
        final: true,
        text
      })
      speech(run, {
        kind: 'intent',
        stage: 'accepted',
        commit: { action: 'answer', intentId: 'answer', version: 1, tip }
      })
      await vi.advanceTimersByTimeAsync(2500)
    })
    const rows = useListening.getState().threads[id]!.rows
    expect(rows).toHaveLength(1)
    expect(rows[0]?.text).not.toContain('A question came up.')
    if (optOut) {
      expect(history).not.toHaveBeenCalled()
      expect(rows[0]?.tip?.draft).toContain('关于“alignment”的文章')
    } else {
      expect(history).toHaveBeenCalled()
      expect(rows[0]?.tip).toEqual(tip)
    }
  }
)
