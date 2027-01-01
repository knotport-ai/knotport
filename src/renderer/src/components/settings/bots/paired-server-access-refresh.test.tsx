// @vitest-environment happy-dom
// "Messages from other computers" keeps its switches when a re-read is refused, and says so once;
// the next good read takes the notice away.
import { act, cleanup, render, renderHook, screen, waitFor } from '@testing-library/react'
import { toast } from 'sonner'
import { afterEach, expect, it, vi } from 'vitest'
import type { PairedServerListItem } from '../../../../../shared/rpc-contract/paired-server-asks-params'
import { TooltipProvider } from '@/components/ui/tooltip'

const reply = vi.hoisted(() => ({ refuse: false }))
const callRuntimeRpc = vi.hoisted(() =>
  vi.fn(async (_target: unknown, method: string) => {
    if (method === 'status.get') {
      return { hostDescriptor: { installationId: 'install-1' } }
    }
    if (reply.refuse) {
      throw new Error('host refused')
    }
    return { servers: [SERVER] }
  })
)
vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({ callRuntimeRpc }))

const SERVER: PairedServerListItem = vi.hoisted(() => ({
  environmentId: 'env-1',
  serverName: 'Build box',
  serverKey: null,
  platform: 'linux',
  access: 'allowed',
  supported: true
}))

import {
  requestPairedServerHost,
  usePairedServerHosts,
  usePairedServerReadRefused
} from '@/components/bots/use-paired-server-client-mentions'
import { usePairedServerAgentAccess } from './use-paired-server-agent-access'
import { PairedServerAgentAccessSection } from './PairedServerAgentAccessSwitch'

const NOTICE = 'Couldn’t refresh which computers may send messages here. Showing the last read.'

afterEach(() => {
  cleanup()
  reply.refuse = false
  vi.spyOn(console, 'error').mockRestore()
})

it('marks a paired computer’s refused re-read and clears it on the next good one', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const host = 'runtime:env-host'
  const { result } = renderHook(() => ({
    refused: usePairedServerReadRefused(host),
    reads: usePairedServerHosts(false)
  }))
  act(() => requestPairedServerHost(host, true))
  await waitFor(() => expect(callRuntimeRpc).toHaveBeenCalledTimes(2))
  expect(result.current.refused).toBe(false)

  reply.refuse = true
  await act(async () => {
    requestPairedServerHost(host, true)
    await vi.waitFor(() => expect(callRuntimeRpc).toHaveBeenCalledTimes(4))
  })
  await waitFor(() => expect(result.current.refused).toBe(true))

  reply.refuse = false
  await act(async () => {
    requestPairedServerHost(host, true)
    await vi.waitFor(() => expect(callRuntimeRpc).toHaveBeenCalledTimes(6))
  })
  await waitFor(() => expect(result.current.refused).toBe(false))
})

it('keeps this computer’s switches on a refused re-read and says so until a read answers', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  callRuntimeRpc.mockClear()
  const { result, rerender } = renderHook(({ ids }) => usePairedServerAgentAccess(ids), {
    initialProps: { ids: ['env-1'] }
  })
  await waitFor(() => expect(result.current.servers.get('env-1')?.serverName).toBe('Build box'))
  expect(result.current.refreshFailed).toBe(false)

  reply.refuse = true
  rerender({ ids: ['env-1', 'env-2'] })
  await waitFor(() => expect(result.current.refreshFailed).toBe(true))
  expect(result.current.servers.get('env-1')?.serverName).toBe('Build box')

  reply.refuse = false
  rerender({ ids: ['env-1'] })
  await waitFor(() => expect(result.current.refreshFailed).toBe(false))
})

// A change is shown while it is out, but only an answer confirms it: refused, the switch goes back to the
// last confirmed value, and "the last read" is said only beside a confirmed one.
it('puts a refused change back to the last confirmed switch before saying it is the last read', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(toast, 'error').mockImplementation(() => '')
  const answer = callRuntimeRpc.getMockImplementation()!
  const writes: { params: unknown; refuse: (error: Error) => void }[] = []
  callRuntimeRpc.mockImplementation((target: unknown, method: string, params?: unknown) =>
    method === 'pairedServerAsks.setServerAccess'
      ? new Promise((_resolve, reject) => writes.push({ params, refuse: reject }))
      : answer(target, method)
  )
  try {
    const { result } = renderHook(() => usePairedServerAgentAccess(['env-1']))
    await waitFor(() => expect(result.current.servers.get('env-1')?.access).toBe('allowed'))

    act(() => result.current.setAccess('env-1', false))
    await waitFor(() => expect(writes).toHaveLength(1))
    expect(writes[0].params).toEqual({ environmentId: 'env-1', allowed: false })
    expect(result.current.servers.get('env-1')?.access).toBe('dismissed')
    expect(result.current.refreshFailed).toBe(false)

    reply.refuse = true
    await act(async () => writes[0].refuse(new Error('host refused')))
    await waitFor(() => expect(result.current.refreshFailed).toBe(true))
    expect(result.current.servers.get('env-1')?.access).toBe('allowed')
  } finally {
    callRuntimeRpc.mockImplementation(answer)
  }
})

it('says the switches are the last read once, under them', () => {
  const { rerender } = render(
    <TooltipProvider>
      <PairedServerAgentAccessSection servers={[SERVER]} onChange={() => {}} />
    </TooltipProvider>
  )
  expect(screen.queryByText(NOTICE)).toBeNull()
  rerender(
    <TooltipProvider>
      <PairedServerAgentAccessSection servers={[SERVER]} refreshFailed onChange={() => {}} />
    </TooltipProvider>
  )
  expect(screen.getAllByText(NOTICE)).toHaveLength(1)
  expect(screen.getByRole('switch')).toBeTruthy()
})
