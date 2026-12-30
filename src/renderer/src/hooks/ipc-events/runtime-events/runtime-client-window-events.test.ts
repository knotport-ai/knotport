// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest'
import {
  onNetworkAccessChanged,
  onNetworkAccountChanged
} from '@/lib/network-access-changed-window-event'
import {
  LOCAL_EXECUTION_HOST_ID,
  toRuntimeExecutionHostId
} from '../../../../../shared/execution-host/execution-host'
import { emitRuntimeClientWindowEvent } from './runtime-client-window-events'

it.each([
  ['access', false, onNetworkAccessChanged, onNetworkAccountChanged],
  ['account', true, onNetworkAccountChanged, onNetworkAccessChanged]
])(
  'tells of a changed network %s only those who show that server’s account',
  (_what, accountChanged, on, onOther) => {
    const [here, there, elsewhere, other] = [vi.fn(), vi.fn(), vi.fn(), vi.fn()]
    const stops = [
      on(here, LOCAL_EXECUTION_HOST_ID),
      on(there, toRuntimeExecutionHostId('server-1')),
      on(elsewhere, toRuntimeExecutionHostId('server-2')),
      onOther(other, toRuntimeExecutionHostId('server-1'))
    ]
    const event = { type: 'networkAccessChanged', accountChanged } as const
    expect(emitRuntimeClientWindowEvent('server-1', event)).toBe(true)
    for (const stop of stops) {
      stop()
    }
    emitRuntimeClientWindowEvent('server-1', event)
    expect(there).toHaveBeenCalledTimes(1)
    expect(here).not.toHaveBeenCalled()
    expect(elsewhere).not.toHaveBeenCalled()
    expect(other).not.toHaveBeenCalled()
  }
)
