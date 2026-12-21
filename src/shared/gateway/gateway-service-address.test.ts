import { describe, expect, it } from 'vitest'
import {
  KNOTPORT_GATEWAY_SERVICE,
  KNOTPORT_GATEWAY_SERVICE_URL,
  gatewayServiceHost,
  gatewayServiceOrigin
} from './gateway-service-address'

describe('gatewayServiceOrigin', () => {
  it('reads a bare host as https and keeps only the origin', () => {
    expect(gatewayServiceOrigin(' gateway.example.com ')).toBe('https://gateway.example.com')
    expect(gatewayServiceOrigin('https://gateway.example.com:8443/path?x=1')).toBe(
      'https://gateway.example.com:8443'
    )
    expect(gatewayServiceHost('gateway.example.com/')).toBe('gateway.example.com')
  })

  it('reads the Knotport gateway by name, so its address can move without touching settings', () => {
    expect(gatewayServiceOrigin(KNOTPORT_GATEWAY_SERVICE)).toBe(KNOTPORT_GATEWAY_SERVICE_URL)
  })

  it('allows plain http only on this computer', () => {
    expect(gatewayServiceOrigin('http://127.0.0.1:8080')).toBe('http://127.0.0.1:8080')
    expect(gatewayServiceOrigin('http://gateway.example.com')).toBeNull()
  })

  it('refuses what is not an address', () => {
    for (const text of [
      '',
      '   ',
      'not an address',
      'ftp://gateway.example.com',
      'gateway',
      'https://a:b@gateway.example.com',
      null,
      undefined
    ]) {
      expect(gatewayServiceOrigin(text)).toBeNull()
    }
  })
})
