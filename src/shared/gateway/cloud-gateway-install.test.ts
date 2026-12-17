import { describe, expect, it } from 'vitest'
import {
  cloudGatewayDnsAlias,
  cloudGatewayHttpsHost,
  cloudGatewayPrivateHost,
  gatewayReach,
  parseSshServer,
  validGatewayTarget
} from './cloud-gateway-install'

describe('cloud gateway public host', () => {
  it('names a public address and keeps a real host name', () => {
    expect(cloudGatewayDnsAlias('203.0.113.7')).toBe('203-0-113-7.sslip.io')
    expect(cloudGatewayDnsAlias('192.168.1.2')).toBeNull()
    expect(cloudGatewayDnsAlias('gateway.example.com')).toBeNull()
    expect(cloudGatewayHttpsHost('203.0.113.7')).toBe('203.0.113.7')
    expect(cloudGatewayHttpsHost(' Gateway.Example.com. ')).toBe('gateway.example.com')
  })
  it('refuses what a phone on another network could not reach, and anything unsafe', () => {
    for (const value of [
      '192.168.1.4',
      '10.0.0.2',
      '172.20.0.1',
      '100.100.1.1',
      '127.0.0.1',
      '999.1.1.1',
      'nas.local',
      'myserver',
      'a.com;rm -rf /',
      "a'b.com",
      ''
    ]) {
      expect(cloudGatewayHttpsHost(value)).toBeNull()
    }
  })
})

describe('addresses for a gateway on a private network', () => {
  it('takes Tailscale and private IPv4 addresses only', () => {
    expect(cloudGatewayPrivateHost('100.66.1.2')).toBe('100.66.1.2')
    expect(cloudGatewayPrivateHost('192.168.1.9')).toBe('192.168.1.9')
    for (const other of ['203.0.113.7', '127.0.0.1', '169.254.1.1', '10.0.0.999', 'box.local']) {
      expect(cloudGatewayPrivateHost(other)).toBeNull()
    }
  })

  it('tells which network reaches a gateway', () => {
    expect(gatewayReach('wss://gw.example.com')).toBe('internet')
    expect(gatewayReach('ws://100.66.1.2:8787')).toBe('tailscale')
    expect(gatewayReach('ws://10.1.2.3:8787')).toBe('private')
  })

  it('reads what people paste for a server', () => {
    expect(parseSshServer('203.0.113.7')).toEqual({ host: '203.0.113.7' })
    expect(parseSshServer('me@box:2222')).toEqual({ host: 'box', username: 'me', port: 2222 })
    expect(parseSshServer('ssh -p 2222 me@203.0.113.7')).toEqual({
      host: '203.0.113.7',
      username: 'me',
      port: 2222
    })
  })
})

it('accepts plain server targets and requires a path for key files', () => {
  const target = { host: 'box', username: 'admin', port: 22 }
  expect(validGatewayTarget({ ...target, identityFile: '~/.ssh/example' })).toBe(true)
  for (const bad of [
    { host: '-option' },
    { username: 'two names' },
    { port: 0 },
    { port: 65536 },
    { identityFile: 'key\nfile' }
  ]) {
    expect(validGatewayTarget({ ...target, ...bad })).toBe(false)
  }
})
