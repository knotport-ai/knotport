// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type {
  SharedBotDisclosureBasis,
  SharedBotPendingApproval
} from '../../../../shared/bots/shared-bot-pending-approvals'
import { SharedBotApprovalCard } from './SharedBotApprovalCard'

vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))
afterEach(cleanup)

const TEXT = 'We can keep 95k for the launch event.'
const ids = { sessionId: 'session', promptId: 'prompt' }

function show(disclosure?: Partial<SharedBotDisclosureBasis>) {
  const onRespond = vi.fn(async () => ({ ok: true as const }))
  const approval: SharedBotPendingApproval = {
    ...ids,
    botId: 'bot_alice',
    botName: 'Finance',
    conversationId: '0193a600-1122-7000-8abc-001122334499',
    runId: 'run',
    kind: 'discussion_disclosure',
    title: 'Share this?',
    requestText: TEXT,
    requesterDisplayName: 'Bob',
    ...(disclosure
      ? {
          disclosure: {
            sources: [],
            usesOwnerAnswer: false,
            contains: [],
            blocked: false,
            ...disclosure
          }
        }
      : {}),
    createdAt: 1
  }
  render(<SharedBotApprovalCard approval={approval} bot={null} onRespond={onRespond} />)
  const press = async (name: string): Promise<void> => {
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name }))
    })
  }
  return { onRespond, press }
}

/** What each button shows, without the busy words it only keeps room for. */
const buttons = (): string[] =>
  screen
    .getAllByRole('button')
    .map((button) =>
      [...button.querySelectorAll('[aria-hidden="true"]')].reduce(
        (text, hidden) => text.replace(hidden.textContent, ''),
        button.textContent
      )
    )

const expectNoFilledButton = (): void => {
  for (const button of screen.getAllByRole('button')) {
    expect(button.dataset.variant).toMatch(/^ghost/)
  }
}

it('shows the exact outgoing text, what it rests on, and shares it unchanged', async () => {
  const { onRespond, press } = show({
    sources: ['Budget', 'Events'],
    usesOwnerAnswer: true,
    contains: ['consulted', 'amount']
  })
  expect(screen.getByText("Share this with Bob's Bot?")).toBeTruthy()
  expect(screen.getByText(TEXT)).toBeTruthy()
  expect(screen.getByText('Based on: Budget · Events · your answer')).toBeTruthy()
  expect(
    screen.getByText("It mentions: a local bot's private answer · an amount of money")
  ).toBeTruthy()
  expect(buttons()).toEqual(['Share', 'Edit', 'Keep private'])
  expectNoFilledButton()
  await press('Share')
  expect(onRespond).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ ...ids, decision: 'approve' })
  )
})

it('sends the edited text only, and nothing once cleared', async () => {
  const { onRespond, press } = show({ contains: ['amount'] })
  await press('Edit')
  expectNoFilledButton()
  const field = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Text to send' })
  expect(field.value).toBe(TEXT)
  fireEvent.change(field, { target: { value: '   ' } })
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Send edited text' }).disabled).toBe(
    true
  )
  fireEvent.change(field, { target: { value: ' We can go lower. ' } })
  await press('Send edited text')
  expect(onRespond).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ ...ids, decision: 'approve', guidance: 'We can go lower.' })
  )
})

it.each([
  ['a blocked text', { blocked: true, contains: ['credential'] } as const],
  ['a text without its basis', undefined]
])('never offers %s as written', async (_name, disclosure) => {
  const { onRespond, press } = show(disclosure)
  expect(buttons()).toEqual(['Edit', 'Keep private'])
  await press('Keep private')
  expect(onRespond).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ ...ids, decision: 'deny' })
  )
})
