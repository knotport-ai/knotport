// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { toast } from 'sonner'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { clearAsyncCache } from '@/hooks/use-cached-async'
import type { EphemeralVmRuntimeRecord } from '../../../../../../shared/remote-runtime/ephemeral-vm-store/ephemeral-vm-runtimes'
import { TooltipProvider } from '../../../ui/tooltip'
import { EphemeralVmRuntimesSection, visibleRuntimes } from './EphemeralVmRuntimesSection'

vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))
vi.mock('./CloudVmSetupGuide', () => ({
  CloudVmSetupGuide: ({ refreshAction }: { refreshAction: React.ReactNode }) => refreshAction
}))

const running: EphemeralVmRuntimeRecord = {
  id: 'vm-1',
  recipeId: 'cloud-dev',
  workspaceName: 'login-form',
  status: 'running',
  cleanupStatus: 'not_started',
  createdAt: 1,
  updatedAt: 1
}
const cleaning: EphemeralVmRuntimeRecord = { ...running, cleanupStatus: 'running' }
const stopped: EphemeralVmRuntimeRecord = {
  ...running,
  cleanupStatus: 'failed',
  cleanupLastError: 'The provider refused'
}

type Read = {
  answer: (list: EphemeralVmRuntimeRecord[]) => Promise<void>
  fail: () => Promise<void>
}
const reads: Read[] = []
const forgetRuntime = vi.fn(async () => {})
const stopCleanup = vi.fn(async () => {})
const cleanupVm = vi.fn()
const settle = (): Promise<unknown> => act(() => vi.advanceTimersByTimeAsync(0))
const poll = (): Promise<unknown> => act(() => vi.advanceTimersByTimeAsync(1_000))

beforeEach(() => {
  vi.useFakeTimers()
  reads.length = 0
  clearAsyncCache(visibleRuntimes)
  vi.stubGlobal('api', {
    ephemeralVm: {
      listRuntimes: () =>
        new Promise((resolve, reject) =>
          reads.push({
            answer: async (list) => {
              resolve(list)
              await settle()
            },
            fail: async () => {
              reject(new Error('The list is locked'))
              await settle()
            }
          })
        ),
      forgetRuntime,
      stopCleanup,
      cleanup: cleanupVm
    }
  })
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

const open = (): ReturnType<typeof render> =>
  render(<EphemeralVmRuntimesSection />, { wrapper: TooltipProvider })
const button = (name: string): HTMLElement => screen.getByRole('button', { name })

/** Opens the page with a first answer, so what follows is about a list someone is looking at. */
async function openWith(...list: EphemeralVmRuntimeRecord[]): Promise<void> {
  open()
  await reads[0].answer(list)
}

it('shows the latest read when an older one answers last', async () => {
  await openWith(cleaning)
  await poll()
  // Removing the runtime reads the list again while the poll is still out.
  await reads[1].answer([stopped])
  fireEvent.click(button('Remove from list'))
  await settle()
  fireEvent.click(button('Remove from list'))
  await settle()
  expect(reads).toHaveLength(4)
  await reads[3].answer([{ ...running, workspaceName: 'newest' }])
  await reads[2].answer([{ ...running, workspaceName: 'older' }])
  expect(screen.getByText('newest')).toBeTruthy()
  expect(screen.queryByText('older')).toBeNull()
})

it('lets a poll left running by an earlier visit change nothing', async () => {
  await openWith(cleaning)
  await poll()
  cleanup()
  open()
  await reads[2].answer([{ ...running, workspaceName: 'newest' }])
  await reads[1].answer([{ ...cleaning, workspaceName: 'older' }])
  expect(screen.getByText('newest')).toBeTruthy()
})

it('offers no action on a list from an earlier visit until it is read again', async () => {
  await openWith(running)
  cleanup()
  open()
  expect(button('Cleanup')).toHaveProperty('disabled', true)
  expect(button('Remove from list')).toHaveProperty('disabled', true)
  await reads[1].answer([running])
  expect(button('Cleanup')).toHaveProperty('disabled', false)
})

it('offers no action once the list can not be read, and all of them when it can again', async () => {
  await openWith(running)
  fireEvent.click(button('Refresh Cloud VM runtimes'))
  await reads[1].fail()
  // Said in plain words; the read's own message stays out of the toast.
  expect(toast.error).toHaveBeenCalledWith('Couldn’t load Cloud VM runtimes.')
  expect(button('Cleanup')).toHaveProperty('disabled', true)
  fireEvent.click(button('Refresh Cloud VM runtimes'))
  await reads[2].answer([running])
  expect(button('Cleanup')).toHaveProperty('disabled', false)
})

it('holds back Stop while polls fail, without a message for each one', async () => {
  await openWith(cleaning)
  expect(button('Stop cleanup')).toHaveProperty('disabled', false)
  await poll()
  await reads[1].fail()
  expect(button('Stop cleanup')).toHaveProperty('disabled', true)
  await poll()
  await reads[2].fail()
  expect(toast.error).not.toHaveBeenCalled()
  await poll()
  await reads[3].answer([cleaning])
  expect(button('Stop cleanup')).toHaveProperty('disabled', false)
})

it('takes back the question about stopping once the cleanup has ended', async () => {
  await openWith(cleaning)
  fireEvent.click(button('Stop cleanup'))
  expect(within(screen.getByRole('dialog')).getByText('login-form')).toBeTruthy()
  await poll()
  await reads[1].answer([stopped])
  expect(screen.queryByRole('dialog')).toBeNull()
  // A cleanup started again later is another one.
  fireEvent.click(button('Refresh Cloud VM runtimes'))
  await reads[2].answer([cleaning])
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(stopCleanup).not.toHaveBeenCalled()
})

it('starts no new cleanup on a row until the request to stop the last one is over', async () => {
  let stop = (): void => {}
  stopCleanup.mockReturnValueOnce(new Promise((resolve) => (stop = () => resolve())))
  await openWith(cleaning)
  fireEvent.click(button('Stop cleanup'))
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Stop cleanup' }))
  expect(stopCleanup).toHaveBeenCalledOnce()
  await poll()
  await reads[1].answer([stopped])
  // The list already calls it stopped, so the dialog is gone and Retry has taken Stop's place.
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(button('Retry cleanup')).toHaveProperty('disabled', true)
  expect(button('Remove from list')).toHaveProperty('disabled', true)
  fireEvent.click(button('Retry cleanup'))
  expect(cleanupVm).not.toHaveBeenCalled()
  stop()
  await settle()
  await reads.at(-1)?.answer([stopped])
  expect(button('Retry cleanup')).toHaveProperty('disabled', false)
  expect(button('Remove from list')).toHaveProperty('disabled', false)
})
