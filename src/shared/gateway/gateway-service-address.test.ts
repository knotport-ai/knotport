import { describe, expect, it } from 'vitest'
import {
  KNOTPORT_GATEWAY_SERVICE,
  KNOTPORT_GATEWAY_SERVICE_URL,
  gatewayServiceHost,
  gatewayServiceOrigin,
  isValidGatewayOperatorKey
} from './gateway-service-address'

describe('gatewayServiceOrigin', () => {
  it('points the managed Knotport gateway at relay.knotport.com and honors KNOTPORT_RELAY_URL overrides', () => {
    expect(KNOTPORT_GATEWAY_SERVICE_URL).toBe('https://relay.knotport.com')
    expect(gatewayServiceOrigin(KNOTPORT_GATEWAY_SERVICE, {})).toBe('https://relay.knotport.com')
    expect(
      gatewayServiceOrigin(KNOTPORT_GATEWAY_SERVICE, {
        KNOTPORT_RELAY_URL: 'https://staging-relay.knotport.com/path'
      })
    ).toBe('https://staging-relay.knotport.com')
    expect(
      gatewayServiceOrigin(KNOTPORT_GATEWAY_SERVICE, {
        KNOTPORT_RELAY_URL: 'http://127.0.0.1:8080'
      })
    ).toBe('http://127.0.0.1:8080')
    expect(
      gatewayServiceOrigin(KNOTPORT_GATEWAY_SERVICE, {
        KNOTPORT_RELAY_URL: 'not an origin'
      })
    ).toBe('https://relay.knotport.com')
  })

  it('reads a bare host as https and keeps only the origin', () => {
    expect(gatewayServiceOrigin(' gateway.example.com ')).toBe('https://gateway.example.com')
    expect(gatewayServiceOrigin('https://gateway.example.com:8443/path?x=1')).toBe(
      'https://gateway.example.com:8443'
    )
    expect(gatewayServiceHost('gateway.example.com/')).toBe('gateway.example.com')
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

  it('accepts only operator gateway keys starting with kgk_', () => {
    expect(isValidGatewayOperatorKey('kgk_operator_secret_123')).toBe(true)
    expect(isValidGatewayOperatorKey('  kgk_team.key-01  ')).toBe(true)
    for (const invalid of ['', 'kgk_', 'eyJhbGciOiJIUzI1NiJ9.cloud.token', 'kgk_bad space', null]) {
      expect(isValidGatewayOperatorKey(invalid)).toBe(false)
    }
  })
})
