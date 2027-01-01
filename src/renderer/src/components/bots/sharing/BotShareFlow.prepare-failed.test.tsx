// @vitest-environment happy-dom
// A refused preparation is said once, where the share's contents stood: the footer leaves it to them.
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store'
import type { Bot } from '../../../../../shared/bot-types'
import { KNOTPORT_CONNECTED } from '../knotport-sign-in.test-fixture'
import { BotShareFlow } from './BotShareFlow'

const bot: Bot = {
  id: 'bot-builder',
  name: 'Bot builder',
  hostId: 'local',
  folder: 'bot-builder',
  folderWorkspaceId: 'fw-builder',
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

afterEach(() => {
  cleanup()
})

it('says a refused preparation once, in the contents, and nothing in the footer', async () => {
  const call = vi.fn(async ({ method }: { method: string }) =>
    method === 'bots.share.status'
      ? { ok: true, result: { status: 'ok', value: [] } }
      : { ok: false, error: { code: 'runtime_error', message: 'disk full' } }
  )
  Reflect.set(window, 'api', { ...window.api, runtime: { call } })
  useAppStore.setState({ knotportProfileAuthStatus: KNOTPORT_CONNECTED })
  render(
    <TooltipProvider>
      <BotShareFlow bot={bot} link={null} onClose={() => {}} />
    </TooltipProvider>
  )

  expect(await screen.findByText('Couldn’t prepare the share')).toBeTruthy()
  expect(call).toHaveBeenCalledWith(expect.objectContaining({ method: 'bots.share.prepare' }))
  expect(screen.queryAllByRole('alert')).toHaveLength(0)
  expect(screen.getAllByRole('status')).toHaveLength(1)
  expect(screen.getAllByRole('button', { name: 'Try again' })).toHaveLength(1)
})
