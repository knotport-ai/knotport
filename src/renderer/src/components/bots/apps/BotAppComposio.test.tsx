// @vitest-environment happy-dom
// Add apps' With Composio search: its count says how many apps match only once Composio's own search
// (or the key's status, without it) has answered, and a refused read is said with a Try again that reads
// that same thing again, never as "no match".
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { ComposioApp } from '../../../../../shared/composio/composio-apps'
import type { ComposioBotView } from '../composio/composio-client'
import { ComposioSearchGroup, type ComposioActions } from './BotAppComposio'
import type * as ComposioClient from '../composio/composio-client'

const client = vi.hoisted(() => ({ readComposioApps: vi.fn(), rereadComposioBot: vi.fn() }))
vi.mock('../composio/composio-client', async (original) => ({
  ...(await original<typeof ComposioClient>()),
  readComposioApps: client.readComposioApps,
  rereadComposioBot: client.rereadComposioBot
}))

const bot = { hostId: 'local' as const, id: 'ada' }
const NOTION_PAGES: ComposioApp = {
  slug: 'notion_pages',
  name: 'Notion pages',
  description: 'Pages',
  logo: null,
  signIn: 'composio'
}
const OK: ComposioBotView = {
  status: { key: 'ok', limit: null, added: true },
  connections: { connections: [], pending: [] },
  error: null
}
const UNREAD: ComposioBotView = { status: null, connections: null, error: null }
const actions: ComposioActions = { add: () => {}, resume: () => {}, manage: () => {} }
const NO_MATCH = 'No apps match'

beforeEach(() => {
  client.readComposioApps.mockReset()
  client.rereadComposioBot.mockReset()
})
afterEach(cleanup)

function search(view: ComposioBotView, query: string): void {
  render(
    <ComposioSearchGroup
      bot={bot}
      query={query}
      view={view}
      actions={actions}
      divided={false}
      empty={<p>{NO_MATCH}</p>}
    />,
    { wrapper: TooltipProvider }
  )
}

const count = (): string | null =>
  document.querySelector('section[aria-label="With Composio"] h3 .tabular-nums')?.textContent ??
  null

it('counts the curated matches only once Composio’s search has answered', async () => {
  let answer: (page: unknown) => void = () => {}
  client.readComposioApps.mockReturnValue(new Promise((resolve) => (answer = resolve)))
  search(OK, 'notion')
  expect(screen.getByText('Notion')).toBeTruthy()
  expect(count()).toBeNull()
  await waitFor(() => expect(client.readComposioApps).toHaveBeenCalledTimes(1))
  await act(async () => answer({ apps: [NOTION_PAGES], nextCursor: null }))
  expect(count()).toBe('2')
})

it('says a refused search under no curated match, and Try again searches again', async () => {
  client.readComposioApps.mockRejectedValue(new Error('Composio is down'))
  search(OK, 'zzz')
  expect(await screen.findByText('Couldn’t load Composio’s apps')).toBeTruthy()
  expect(screen.queryByText(NO_MATCH)).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
  await waitFor(() => expect(client.readComposioApps).toHaveBeenCalledTimes(2))
  expect(client.rereadComposioBot).not.toHaveBeenCalled()
})

it('claims nothing while the key’s status is out, and counts nothing it may add to', () => {
  search(UNREAD, 'zzz')
  expect(screen.getByText('Reading Composio’s apps…')).toBeTruthy()
  expect(screen.queryByText(NO_MATCH)).toBeNull()
  cleanup()
  search(UNREAD, 'notion')
  expect(screen.getByText('Notion')).toBeTruthy()
  expect(count()).toBeNull()
})

it('says a refused status read, and Try again reads the bot’s Composio again', () => {
  search({ ...UNREAD, statusFailed: true }, 'zzz')
  expect(screen.getByText('Couldn’t load Composio’s apps')).toBeTruthy()
  expect(screen.queryByText(NO_MATCH)).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
  expect(client.rereadComposioBot).toHaveBeenCalledTimes(1)
  expect(client.rereadComposioBot).toHaveBeenCalledWith(bot)
  expect(client.readComposioApps).not.toHaveBeenCalled()
})

it('counts the curated matches once the key is known not to search Composio', () => {
  search(
    { status: { key: 'none', limit: null, added: false }, connections: null, error: null },
    'notion'
  )
  expect(count()).toBe('1')
})
