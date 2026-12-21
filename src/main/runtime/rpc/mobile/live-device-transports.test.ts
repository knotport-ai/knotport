import { expect, it } from 'vitest'
import { liveDeviceTransports } from './live-device-transports'

const socket = (deviceId: string, transport: 'direct' | 'relay') => ({
  device: { deviceId },
  transport: { transport }
})

it('reports each connected device once, preferring Relay when it holds both routes', () => {
  const live = liveDeviceTransports([
    socket('phone', 'direct'),
    socket('phone', 'relay'),
    socket('mac', 'relay'),
    socket('mac', 'direct'),
    socket('laptop', 'direct')
  ])
  expect([...live]).toEqual([
    ['phone', 'relay'],
    ['mac', 'relay'],
    ['laptop', 'direct']
  ])
})

it('reports nothing while no device is connected', () => {
  expect(liveDeviceTransports([]).size).toBe(0)
})
