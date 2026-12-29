// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { KnotportdManagedStaleLockReclaimResult } from '../../../../../../shared/remote-runtime/knotportd-lifecycle/knotportd-managed-runtime'
import { SshHostRecoverServerDialog } from './SshHostRecoverServerAction'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const eligible: KnotportdManagedStaleLockReclaimResult = {
  status: 'eligible',
  message: 'The lock was written before this host last restarted.',
  lockPath: '/home/dev/.knotport/knotportd.lock',
  evidence: {
    pid: 4182,
    host: 'devbox',
    bootId: 'boot-1',
    currentBootId: 'boot-2',
    ageMinutes: 190,
    nonce: 'nonce-1'
  }
}

it('shows the clear button from the start and turns it on only for a lock the user confirmed', async () => {
  let answer: (result: KnotportdManagedStaleLockReclaimResult) => void = () => {}
  const reclaimStaleLock = vi.fn(
    () =>
      new Promise<KnotportdManagedStaleLockReclaimResult>((resolve) => {
        answer = resolve
      })
  )
  vi.stubGlobal('api', { runtimeEnvironments: { managedKnotportd: { reclaimStaleLock } } })
  render(
    <SshHostRecoverServerDialog
      status={{
        kind: 'managed',
        environmentId: 'env-devbox',
        serving: { state: 'unverifiable', detail: 'Run `knotportd --reclaim-stale-lock` there.' }
      }}
      open
      onOpenChange={vi.fn()}
      onChanged={vi.fn()}
    />
  )
  const clear = screen.getByRole('button', { name: 'Clear lock & restart' })
  expect(clear.hasAttribute('disabled')).toBe(true)
  await act(async () => answer(eligible))
  expect(clear.isConnected).toBe(true)
  expect(clear.hasAttribute('disabled')).toBe(true)
  fireEvent.click(screen.getByRole('checkbox'))
  expect(clear.hasAttribute('disabled')).toBe(false)
  fireEvent.click(clear)
  expect(reclaimStaleLock).toHaveBeenLastCalledWith({
    selector: 'env-devbox',
    yes: true,
    expectNonce: 'nonce-1'
  })
  expect(clear.getAttribute('aria-busy')).toBe('true')
})
