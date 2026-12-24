// @vitest-environment happy-dom

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { AvatarStudioResult } from '../../../../shared/bots/avatar-studio-result'
import type { BotAvatarDrawParams } from '../../../../shared/rpc-contract/bot-avatar-params'
import { NewBotHero } from './NewBotHero'
import { useAvatarStudio } from './avatar-studio/use-avatar-studio'
import { useBotAvatarIntakeState } from './use-bot-avatar-intake'
import { useNewBotPicture, type NewBotPicture } from './use-new-bot-picture'

const SVG = `<svg viewBox="0 0 120 120"><g data-anim="head"><circle cx="50" cy="70" r="40" fill="#EEEEEE"/><g data-anim="eyes"><rect x="30" y="60" width="6" height="18" fill="#222222"/><rect x="56" y="60" width="6" height="18" fill="#222222"/></g></g></svg>`

const mocks = vi.hoisted(() => ({
  ready: ['claude', 'codex'],
  draw: vi.fn(),
  cancel: vi.fn()
}))
vi.mock('@/lib/bot-avatar-studio-rpc', () => ({
  drawBotAvatar: mocks.draw,
  cancelBotAvatarDraw: mocks.cancel
}))
vi.mock('@/lib/bot-catalog', () => ({ uploadBotAvatar: vi.fn() }))
vi.mock('./use-bot-agent-choices', () => ({
  useBotAgentMenu: () => ({
    model: { state: 'settled' },
    ready: mocks.ready,
    choices: mocks.ready,
    defaultAgent: undefined
  })
}))

let picture: NewBotPicture
let answer: (result: AvatarStudioResult) => void

function Hero(): React.JSX.Element {
  picture = useNewBotPicture()
  const studio = useAvatarStudio(picture.onLook)
  const intake = useBotAvatarIntakeState({ onPicture: picture.onUpload, undoable: false })
  return (
    <NewBotHero picture={picture} studio={studio} intake={intake} submitted={false}>
      <input aria-label="Name" />
    </NewBotHero>
  )
}

beforeEach(() => {
  mocks.ready = ['claude', 'codex']
  mocks.cancel.mockClear()
  mocks.draw.mockReset()
  mocks.draw.mockImplementation(
    (_params: BotAvatarDrawParams) =>
      new Promise<AvatarStudioResult>((resolve) => {
        answer = resolve
      })
  )
})
afterEach(cleanup)

const button = (name: string | RegExp): HTMLButtonElement => screen.getByRole('button', { name })
const describeIt = (text: string): void => {
  fireEvent.click(button('Generate'))
  fireEvent.change(screen.getByRole('textbox', { name: 'Describe the character' }), {
    target: { value: text }
  })
}

it('opens on a drawing of its own and rolls another without asking an agent', () => {
  render(<Hero />)
  const first = picture.look
  expect(first.kind).toBe('drawing')
  expect(picture.dirty).toBe(false)
  fireEvent.click(button('Randomize'))
  expect(picture.look).not.toEqual(first)
  expect(picture.look.kind).toBe('drawing')
  expect(picture.dirty).toBe(true)
  expect(mocks.draw).not.toHaveBeenCalled()
})

it('draws what is described with the agent signed in, and shows it', async () => {
  render(<Hero />)
  describeIt('an owl')
  fireEvent.click(button('Draw it'))
  expect(mocks.draw).toHaveBeenCalledWith({
    requestId: expect.any(String),
    agent: 'claude',
    kind: 'drawing',
    prompt: 'an owl'
  })
  expect(screen.getByRole('img', { name: 'A new picture is being drawn' })).toBeTruthy()
  expect(button('Randomize').disabled).toBe(true)
  act(() => answer({ ok: true, kind: 'drawing', svg: SVG }))
  await waitFor(() => expect(picture.look).toMatchObject({ kind: 'drawing', svg: SVG }))
  expect(screen.getByRole('button', { name: 'Drawn by Claude Code', pressed: true })).toBeTruthy()
})

it('keeps the picture and says why when the drawing fails', async () => {
  render(<Hero />)
  const before = picture.look
  describeIt('an owl')
  fireEvent.click(button('Draw it'))
  act(() => answer({ ok: false, reason: 'no-drawing' }))
  expect((await screen.findByRole('alert')).textContent).toMatch(/didn’t send a drawing/)
  expect(picture.look).toBe(before)
})

it('stops a run when asked or left, and drops its late answer', async () => {
  const { unmount } = render(<Hero />)
  const before = picture.look
  describeIt('an owl')
  fireEvent.click(button('Draw it'))
  const first = mocks.draw.mock.lastCall?.[0].requestId
  fireEvent.click(button('Stop drawing'))
  expect(mocks.cancel).toHaveBeenCalledWith(first)
  await act(async () => answer({ ok: true, kind: 'drawing', svg: SVG }))
  expect(picture.look).toBe(before)
  fireEvent.click(button('Draw it'))
  const second = mocks.draw.mock.lastCall?.[0].requestId
  unmount()
  expect(mocks.cancel).toHaveBeenCalledWith(second)
})

it('says what to set up when no agent can draw', () => {
  mocks.ready = []
  render(<Hero />)
  describeIt('an owl')
  expect(screen.getByText(/Set up Claude, Codex or Antigravity/)).toBeTruthy()
  expect(button('Draw it').disabled).toBe(true)
})
