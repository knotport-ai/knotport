// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { makeTestBot } from '../../../../shared/bots/bot.test-fixture'
import {
  BotIdSchema,
  ConversationIdSchema,
  type ActiveAgentRunView
} from '../../../../shared/conversations/chat-view'
import { AccountIdSchema } from '../../../../shared/conversations/people'
import type * as BotRunTraceModule from '../bots/BotRunTrace'
import { setBotRunTraceOpen } from '../bots/shared-bot-session-inspector'
import { ContactChatActiveRuns } from './ContactChatBotStatus'
import type { ContactView } from './people-view-model'

vi.mock('./use-stop-agent-run', () => ({
  useStopAgentRun: () => ({ canStop: true, stopping: false, stop: async () => {} })
}))
vi.mock('../bots/BotRunTrace', (): typeof BotRunTraceModule => ({
  default: ({ bot: { id }, runId }) => <div data-testid="trace">{`${id} ${runId}`}</div>
}))

const ME = AccountIdSchema.parse('acct_me')
const PEER = AccountIdSchema.parse('acct_peer')
const PERSON: ContactView = {
  id: PEER,
  name: 'Riya',
  handle: '@riya',
  face: { kind: 'generated', seed: 'riya' },
  presence: { kind: 'online' },
  agentsAllowed: true
}
const bot = makeTestBot({ id: 'builder', name: 'Builder', hostId: 'local' })

function runs(over: Partial<ActiveAgentRunView>, ownBots = [bot]): React.JSX.Element {
  const run: ActiveAgentRunView = {
    runId: 'run-1',
    conversationId: ConversationIdSchema.parse('0193a601-2200-7000-9001-000000000001'),
    botId: BotIdSchema.parse('builder'),
    ownerAccountId: ME,
    state: 'working',
    startedAt: 1,
    stepLabel: null,
    triggerMessageId: null,
    ...over
  }
  return (
    <TooltipProvider>
      <ContactChatActiveRuns
        activeRuns={over.runId === '' ? [] : [run]}
        latestMessageKey={over.runId === '' ? 'reply' : 'ask'}
        latestMessageBotId={over.runId === '' ? run.botId : null}
        conversation={null}
        ownBots={ownBots}
        accountId={ME}
        person={PERSON}
      />
    </TooltipProvider>
  )
}

function show(...args: Parameters<typeof runs>): HTMLElement | null {
  const { container } = render(runs(...args))
  expect(screen.getByText('Builder')).toBeTruthy()
  return container.querySelector('[data-agent-run-inspect]')
}

afterEach(() => {
  cleanup()
  act(() => setBotRunTraceOpen('run-1', false))
})

it('opens and folds the owner’s own live run under its row, with Stop beside it', async () => {
  const toggle = show({})!
  expect(toggle.textContent).toBe('View run')
  expect(screen.queryByTestId('trace')).toBeNull()
  expect(document.querySelector('[data-stop-agent-run]')?.textContent).toBe('Stop')
  fireEvent.click(toggle)
  expect((await screen.findByTestId('trace')).textContent).toBe('builder run-1')
  expect(toggle.textContent).toBe('Hide run')
  expect(toggle.getAttribute('aria-expanded')).toBe('true')
  expect(screen.queryByRole('dialog')).toBeNull()
  fireEvent.click(toggle)
  await waitFor(() => expect(screen.queryByTestId('trace')).toBeNull())
  expect(toggle.textContent).toBe('View run')
})

it('keeps its controls ahead of the changing step, so Stop never moves under a click', () => {
  const toggle = show({ stepLabel: 'Running checks' })!
  const step = document.querySelector('[data-native-chat-step-label]')!
  const stop = document.querySelector('[data-stop-agent-run]')!
  for (const control of [toggle, stop]) {
    expect(control.compareDocumentPosition(step)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
  }
})

it('folds open steps away once the reply arrives, where a closed row swaps at once', async () => {
  const { container, rerender, unmount } = render(runs({}))
  rerender(runs({ runId: '' }))
  expect(container.querySelector('[data-agent-run-item]')).toBeNull()
  unmount()

  const open = render(runs({}))
  fireEvent.click(open.container.querySelector('[data-agent-run-inspect]')!)
  await screen.findByTestId('trace')
  open.rerender(runs({ runId: '' }))
  expect(open.container.querySelector('[data-agent-run-exiting]')).toBeTruthy()
  await waitFor(() => expect(open.container.querySelector('[data-agent-run-item]')).toBeNull())
})

it('offers nothing on someone else’s run, or for a bot that isn’t on this computer', () => {
  expect(show({ ownerAccountId: PEER })).toBeNull()
  cleanup()
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the catalog lists a paired server's bots with that host's id, which the stored type leaves out.
  const paired = { ...bot, hostId: 'runtime:env-1' as never }
  expect(show({}, [paired])).toBeNull()
})
