// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { DEFAULT_CHIEF_OF_STAFF_CONFIG } from '../../../../shared/bots/chief-of-staff-policy'
import type { Bot } from '../../../../shared/bot-types'
import type { BotPictureSetting } from '../settings/bots/use-bot-picture-setting'
import type * as AvatarLook from './avatar-studio/avatar-look'
import { BotPicturePicker } from './BotPicturePicker'

vi.mock('./use-bot-agent-choices', () => ({
  useBotAgentMenu: () => ({ model: { state: 'loading' }, ready: [], choices: [] })
}))
// A canvas draws the still, which this environment has none of.
vi.mock('./avatar-studio/avatar-look', async (importOriginal) => ({
  ...(await importOriginal<typeof AvatarLook>()),
  lookImage: async (look: AvatarLook.AvatarLook) => ({
    png: 'still',
    ...(look.kind === 'drawing' ? { svg: look.svg } : {})
  })
}))

const bot: Bot = {
  id: 'perf',
  name: 'Perf Manager',
  hostId: 'local',
  folder: 'perf',
  folderWorkspaceId: 'fw-perf',
  agent: 'claude',
  avatar: null,
  paused: false,
  notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
  members: [],
  slack: null,
  linear: null,
  github: null,
  chatSessionId: null,
  createdAt: 1,
  updatedAt: 1
}
const setting = (over: Partial<BotPictureSetting> = {}): BotPictureSetting => ({
  uploaded: false,
  save: vi.fn(async () => true),
  useFace: vi.fn(),
  undo: vi.fn(),
  ...over
})

afterEach(cleanup)
const click = (name: string): void => {
  fireEvent.click(screen.getByRole('button', { name }))
}

it('only looks while browsing, and saves the drawing with its still on Use This One', async () => {
  const picture = setting()
  render(<BotPicturePicker bot={bot} picture={picture} />)
  expect(screen.getByRole('img', { name: 'Current avatar' })).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Use This One' })).toBeNull()
  click('Next picture')
  expect(screen.getByRole('img', { name: 'Picture preview' })).toBeTruthy()
  expect(picture.save).not.toHaveBeenCalled()
  click('Previous picture')
  expect(screen.getByRole('img', { name: 'Current avatar' })).toBeTruthy()
  click('Randomize')
  click('Use This One')
  await waitFor(() =>
    expect(picture.save).toHaveBeenCalledWith({
      png: 'still',
      svg: expect.stringContaining('<svg')
    })
  )
  await waitFor(() => expect(screen.getByRole('img', { name: 'Current avatar' })).toBeTruthy())
})

it('keeps the preview when saving fails', async () => {
  render(<BotPicturePicker bot={bot} picture={setting({ save: async () => false })} />)
  click('Next picture')
  click('Use This One')
  expect((await screen.findByRole('alert')).textContent).toMatch(/Try again/)
  expect(screen.getByRole('img', { name: 'Picture preview' })).toBeTruthy()
})

it('gives only a Chief of Staff its mascot back', () => {
  const picture = setting({ uploaded: true })
  const { rerender } = render(<BotPicturePicker bot={bot} picture={picture} />)
  expect(screen.queryByRole('button', { name: 'Use the default picture' })).toBeNull()
  rerender(
    <BotPicturePicker
      bot={{ ...bot, chiefOfStaff: DEFAULT_CHIEF_OF_STAFF_CONFIG }}
      picture={picture}
    />
  )
  click('Use the default picture')
  expect(picture.useFace).toHaveBeenCalledOnce()
})
