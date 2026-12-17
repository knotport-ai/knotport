import { networkInterfaces, type NetworkInterfaceInfo } from 'node:os'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { directPairingEndpoints, localNameEndpoint } from './direct-endpoints'

vi.mock('node:os', async (original) => ({
  ...(await original<object>()),
  networkInterfaces: vi.fn()
}))

const ipv4 = (address: string): NetworkInterfaceInfo[] => [
  { address, family: 'IPv4', internal: false, netmask: '', mac: '', cidr: null }
]
const server = (bound: string | null) => ({
  getBoundWebSocketHost: () => bound,
  getWebSocketEndpoint: () => 'ws://0.0.0.0:7768'
})

describe('directPairingEndpoints', () => {
  afterEach(() => vi.mocked(networkInterfaces).mockReset())

  it('lists the networks a phone can share, not host-local bridges', async () => {
    vi.mocked(networkInterfaces).mockReturnValue({
      en0: ipv4('192.168.1.8'),
      bridge100: ipv4('192.168.64.1'),
      docker0: ipv4('172.17.0.1'),
      utun2: ipv4('100.64.0.5')
    })
    expect(await directPairingEndpoints(server('0.0.0.0'))).toEqual([
      'ws://100.64.0.5:7768',
      'ws://192.168.1.8:7768'
    ])
  })

  it('offers nothing while only this computer can connect', async () => {
    vi.mocked(networkInterfaces).mockReturnValue({ en0: ipv4('192.168.1.8') })
    expect(await directPairingEndpoints(server('127.0.0.1'))).toEqual([])
    expect(await directPairingEndpoints(server(null))).toEqual([])
  })

  it('adds the local network name only when the computer has one', () => {
    const endpoints = ['ws://192.168.1.8:7768']
    expect(localNameEndpoint(endpoints, 'My-Mac.local')).toBe('ws://my-mac.local:7768')
    expect(localNameEndpoint(['wss://192.168.1.8:8443'], 'My-Mac.local')).toBe(
      'wss://my-mac.local:8443'
    )
    expect(localNameEndpoint(endpoints, 'host.example.com')).toBeNull()
    expect(localNameEndpoint([], 'My-Mac.local')).toBeNull()
  })

  it('preserves wss protocol and omits endpoints when the listener has no explicit port', async () => {
    vi.mocked(networkInterfaces).mockReturnValue({ en0: ipv4('192.168.1.8') })
    expect(
      await directPairingEndpoints({
        getBoundWebSocketHost: () => '0.0.0.0',
        getWebSocketEndpoint: () => 'wss://0.0.0.0:8443'
      })
    ).toEqual(['wss://192.168.1.8:8443'])
    expect(
      await directPairingEndpoints({
        getBoundWebSocketHost: () => '0.0.0.0',
        getWebSocketEndpoint: () => 'wss://0.0.0.0'
      })
    ).toEqual([])
  })
})
