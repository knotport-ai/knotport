// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { I18nProvider } from '@/i18n/I18nProvider'
import type { BotOwnedShare } from '../../../../../shared/bots/bot-share-status'
import { BotSharedLinksList } from './BotSharedLinksList'
import { listBotShares } from './bot-share-rpc'

vi.mock('./bot-share-rpc', () => ({ listBotShares: vi.fn() }))
vi.mock('@/lib/bot-catalog', () => ({ useBots: () => [] }))
vi.mock('./BotShareFlow', () => ({ BotShareFlow: () => null }))
// Stopping a link reads the list again; the dialog itself is not what these tests are about.
vi.mock('./BotShareStopDialog', () => ({
  BotShareStopDialog: ({ onStopped }: { onStopped: () => void }) => (
    <button type="button" onClick={onStopped}>
      Stopped
    </button>
  )
}))
vi.mock('@/components/ui/dropdown-menu', () => ({
  DropdownMenu: ({ children }: { children: ReactNode }) => <>{children}</>,
  DropdownMenuTrigger: ({ children }: { children: ReactNode }) => <>{children}</>,
  DropdownMenuContent: ({ children }: { children: ReactNode }) => <>{children}</>,
  DropdownMenuItem: ({ children, onSelect }: { children: ReactNode; onSelect: () => void }) => (
    <button type="button" onClick={onSelect}>
      {children}
    </button>
  )
}))

const SHARE: BotOwnedShare = {
  id: 'share-1',
  packageId: 'package-1',
  name: 'bot-release-notes',
  displayName: 'Release notes',
  url: 'https://knotport.example/s/release-notes',
  createdAt: '2026-12-01T10:00:00Z',
  canonical: true
}

const REFUSED = 'Couldn’t refresh bot links. Showing the last read.'

type Read = { resolve: (shares: BotOwnedShare[]) => void; reject: (error: Error) => void }
let reads: Read[] = []
let logged: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  reads = []
  vi.mocked(listBotShares).mockImplementation(
    () =>
      new Promise<BotOwnedShare[]>((resolve, reject) => {
        reads.push({ resolve, reject })
      })
  )
  logged = vi.spyOn(console, 'error').mockImplementation(() => undefined)
})

afterEach(() => {
  cleanup()
  logged.mockRestore()
})

function show(): void {
  render(
    <I18nProvider>
      <TooltipProvider>
        <BotSharedLinksList />
      </TooltipProvider>
    </I18nProvider>
  )
}

async function settle(run: () => void): Promise<void> {
  await act(async () => {
    run()
    await Promise.resolve()
  })
}

/** Stop sharing, which reads the list again. */
function stopSharing(): void {
  fireEvent.click(screen.getByRole('button', { name: /stop sharing/i }))
  fireEvent.click(screen.getByRole('button', { name: 'Stopped' }))
}

it('keeps the links it read and says once that a later read was refused, until one answers', async () => {
  show()
  await settle(() => reads[0]?.resolve([SHARE]))
  expect(screen.getByText('Release notes')).toBeTruthy()
  stopSharing()
  await settle(() => reads[1]?.reject(new Error('the share service went away')))
  expect(screen.getByText('Release notes')).toBeTruthy()
  expect(screen.getAllByRole('status').map((node) => node.textContent)).toEqual([REFUSED])
  expect(logged).toHaveBeenCalledWith('[bot-share] shared links read failed', expect.any(Error))
  stopSharing()
  await settle(() => reads[2]?.resolve([SHARE]))
  await waitFor(() => expect(screen.queryByText(REFUSED)).toBeNull())
  expect(screen.getByText('Release notes')).toBeTruthy()
})

it('keeps a newer answer when an older read of the links fails after it', async () => {
  show()
  await settle(() => reads[0]?.resolve([SHARE]))
  stopSharing()
  stopSharing()
  await settle(() => reads[2]?.resolve([SHARE]))
  await settle(() => reads[1]?.reject(new Error('the share service went away')))
  expect(screen.queryByText(REFUSED)).toBeNull()
  expect(screen.getByText('Release notes')).toBeTruthy()
})

it('says the refusal when the newest read fails, even after an older one answered', async () => {
  show()
  await settle(() => reads[0]?.resolve([SHARE]))
  stopSharing()
  stopSharing()
  await settle(() => reads[2]?.reject(new Error('the share service went away')))
  await settle(() => reads[1]?.resolve([]))
  expect(screen.getByText(REFUSED)).toBeTruthy()
  expect(screen.getByText('Release notes')).toBeTruthy()
})
