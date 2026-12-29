// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { ResourceCleanupSnapshot } from '../../../../../shared/workspace-cleanup/resource-cleanup'
import { clearAsyncCache } from '@/hooks/use-cached-async'
import { ResourceManagerSection, resourceSnapshots } from './resource-manager-section'

const resources = vi.fn<() => Promise<ResourceCleanupSnapshot>>()
const gib = 1024 ** 3
const empty = { bytes: 0, count: 0, revision: 'empty' }
const sample = {
  caches: { bytes: 8 * gib, count: 4, revision: 'cache-set' },
  temporary: { bytes: gib, count: 1, revision: 'partial-set' },
  health: {
    swap: { totalBytes: 32 * gib, usedBytes: 18 * gib, elevated: true },
    systemVolume: { availableBytes: 12 * gib, totalBytes: 512 * gib, low: true }
  }
}
beforeEach(() => {
  resources.mockReset()
  clearAsyncCache(resourceSnapshots)
  vi.stubGlobal('api', { workspaceCleanup: { resources } })
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})
it('shows real warning values and replaces the metrics after cache cleanup', async () => {
  resources
    .mockResolvedValueOnce(sample)
    .mockResolvedValueOnce({ ...sample, caches: empty, health: undefined })
  render(<ResourceManagerSection />)
  expect(await screen.findByText('High swap usage')).toBeTruthy()
  expect(screen.getByText('18 GiB')).toBeTruthy()
  expect(screen.getByText('Low disk space')).toBeTruthy()
  expect(screen.getByText('12 GiB free')).toBeTruthy()
  expect(screen.getByText(/4 inactive workspaces/)).toBeTruthy()
  fireEvent.click(screen.getByText('Clear caches'))
  await screen.findByText('0 B')
  expect(resources).toHaveBeenLastCalledWith({ kind: 'caches', revision: 'cache-set' })
  expect(screen.queryByText('High swap usage')).toBeNull()
  expect(screen.getByText('Clear caches').hasAttribute('disabled')).toBe(true)
})
it('keeps a single warning and clears only temporary files', async () => {
  resources
    .mockResolvedValueOnce({ ...sample, health: { swap: sample.health.swap } })
    .mockResolvedValueOnce({ ...sample, temporary: empty })
  render(<ResourceManagerSection />)
  await screen.findByText('High swap usage')
  expect(screen.queryByText('Low disk space')).toBeNull()
  fireEvent.click(screen.getByText('Clear files'))
  await screen.findByText('0 B')
  expect(resources).toHaveBeenLastCalledWith({ kind: 'temporary', revision: 'partial-set' })
  expect(screen.getByText('8 GiB')).toBeTruthy()
})
it('keeps empty rows visible without false alerts on a healthy host', async () => {
  resources.mockResolvedValue({
    caches: empty,
    temporary: empty,
    health: {
      swap: { ...sample.health.swap, usedBytes: 0, elevated: false },
      systemVolume: { ...sample.health.systemVolume, availableBytes: 100 * gib, low: false }
    }
  })
  render(<ResourceManagerSection />)
  await waitFor(() => expect(screen.getAllByText('0 B')).toHaveLength(2))
  expect(screen.queryByText('High swap usage')).toBeNull()
  expect(screen.queryByText('Low disk space')).toBeNull()
  expect(screen.getAllByRole('button').every((button) => button.hasAttribute('disabled'))).toBe(
    true
  )
})
it('shows the last sizes at once on coming back, and clears nothing until they are read again', async () => {
  resources.mockResolvedValueOnce(sample)
  render(<ResourceManagerSection />)
  await screen.findByText('8 GiB')
  cleanup()
  const read = Promise.withResolvers<ResourceCleanupSnapshot>()
  resources.mockReturnValueOnce(read.promise)
  render(<ResourceManagerSection />)
  expect(screen.getByText('8 GiB')).toBeTruthy()
  const clear = screen.getByRole('button', { name: 'Clear caches' })
  expect(clear.hasAttribute('disabled')).toBe(true)
  read.resolve({ ...sample, caches: { ...sample.caches, bytes: 2 * gib } })
  await screen.findByText('2 GiB')
  expect(clear.hasAttribute('disabled')).toBe(false)
})
it('offers a read-only retry when a request fails', async () => {
  resources.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(sample)
  render(<ResourceManagerSection />)
  fireEvent.click(await screen.findByText('Try again'))
  await screen.findByText('Low disk space')
  expect(resources).toHaveBeenLastCalledWith(undefined)
})
