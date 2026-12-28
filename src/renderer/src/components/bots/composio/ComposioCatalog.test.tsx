// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { ComposioApp } from '../../../../../shared/composio/composio-apps'
import { ComposioCatalog } from './ComposioCatalog'
import type { ComposioBotView } from './composio-client'
import type * as ComposioClient from './composio-client'

const client = vi.hoisted(() => ({
  readComposioApps: vi.fn(),
  rereadComposioBot: vi.fn()
}))
vi.mock('./composio-client', async (original) => ({
  ...(await original<typeof ComposioClient>()),
  readComposioApps: client.readComposioApps,
  rereadComposioBot: client.rereadComposioBot
}))

const bot = { hostId: 'local' as const, id: 'ada' }
const GMAIL: ComposioApp = {
  slug: 'gmail',
  name: 'Gmail',
  description: 'Mail',
  logo: null,
  signIn: 'composio'
}
const status = { key: 'ok' as const, limit: null, added: true }

beforeEach(() => {
  client.readComposioApps.mockReset()
  client.rereadComposioBot.mockReset()
  client.readComposioApps.mockResolvedValue({ apps: [GMAIL], nextCursor: null })
})
afterEach(cleanup)

function catalog(view: ComposioBotView): void {
  render(
    <TooltipProvider>
      <ComposioCatalog bot={bot} botName="Ada" view={view} focusSearch={false} />
    </TooltipProvider>
  )
}

const signInsRow = (): HTMLElement => {
  const title = screen.getByText('Couldn’t load Ada’s sign-ins')
  const row = title.closest<HTMLElement>('[data-empty-state]')
  if (!row) {
    throw new Error('No sign-ins row')
  }
  return row
}

// With the sign-ins refused before any answered, nothing says how many apps are connected, or that none
// are: the Connected filter is the word alone and its list says nothing. Try again reads the sign-ins
// again, not Composio's apps.
it('counts nothing and claims nothing while the sign-ins are refused, and Try again reads them again', async () => {
  catalog({ status, connections: null, error: 'refused' })
  expect(await screen.findByText('Gmail')).toBeTruthy()
  const connected = screen.getByRole('radio', { name: 'Connected' })
  // Its name is the word alone; the counted label beside it only holds the width, unseen and unsaid.
  expect(within(connected).getByText('Connected 0').closest('[aria-hidden="true"]')).toBeTruthy()
  fireEvent.click(connected)
  expect(screen.queryByText('Ada has no apps connected yet.')).toBeNull()

  const apps = client.readComposioApps.mock.calls.length
  fireEvent.click(within(signInsRow()).getByRole('button', { name: 'Try again' }))
  expect(client.rereadComposioBot).toHaveBeenCalledTimes(1)
  expect(client.rereadComposioBot).toHaveBeenCalledWith(bot)
  expect(client.readComposioApps).toHaveBeenCalledTimes(apps)
})

it('counts and says none once the sign-ins answered with none', async () => {
  catalog({ status, connections: { connections: [], pending: [] }, error: null })
  expect(await screen.findByText('Gmail')).toBeTruthy()
  fireEvent.click(screen.getByRole('radio', { name: 'Connected 0' }))
  expect(screen.getByText('Ada has no apps connected yet.')).toBeTruthy()
})

// A refresh refused after the sign-ins answered keeps them, counted, with the one failed row.
it('keeps the last sign-ins, counted, when a later read is refused', async () => {
  catalog({
    status,
    connections: {
      connections: [{ id: 'c1', app: 'gmail', name: 'Gmail', status: 'active', label: null }],
      pending: []
    },
    error: 'refused'
  })
  expect(await screen.findAllByText('Gmail')).toHaveLength(1)
  expect(screen.getByRole('radio', { name: 'Connected 1' })).toBeTruthy()
  expect(screen.getAllByText('Couldn’t load Ada’s sign-ins')).toHaveLength(1)
})

it('reads Composio’s apps again from their own Try again, not the sign-ins', async () => {
  client.readComposioApps.mockRejectedValueOnce(new Error('catalog refused'))
  catalog({ status, connections: { connections: [], pending: [] }, error: null })
  const title = await screen.findByText('Couldn’t load Composio’s apps')
  const row = title.closest<HTMLElement>('[data-empty-state]')
  if (!row) {
    throw new Error('No apps row')
  }
  const apps = client.readComposioApps.mock.calls.length
  fireEvent.click(within(row).getByRole('button', { name: 'Try again' }))
  await waitFor(() => expect(client.readComposioApps).toHaveBeenCalledTimes(apps + 1))
  expect(client.rereadComposioBot).not.toHaveBeenCalled()
})
