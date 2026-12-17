import { expect, it, vi } from 'vitest'
import { SshConnectionManager } from '../ssh/connection/ssh-connection-manager'

const session = vi.hoisted(() => ({
  connect: vi.fn(),
  offerPassword: vi.fn(),
  disconnect: vi.fn()
}))
vi.mock('../ssh/connection/ssh-connection', () => ({
  SshConnection: class {
    connect = session.connect
    offerPassword = session.offerPassword
    disconnect = session.disconnect
  }
}))

const server = {
  id: 'test',
  label: 'Gateway',
  host: 'gateway.example.com',
  port: 22,
  username: 'owner'
}
it('never admits an installer connection into the workspace pool or retained credentials', async () => {
  const manager = new SshConnectionManager({ onStateChange: vi.fn() })
  const connection = await manager.connectForGateway(server, 'fixture')
  expect(session.offerPassword).toHaveBeenCalledWith('fixture')
  expect(manager.getConnection(server.id)).toBeUndefined()
  expect(manager.hasCachedCredential(server)).toBe(false)
  await connection.disconnect({ quiet: true })
})
it('disposes failed attempts without retaining their credentials', async () => {
  const manager = new SshConnectionManager({ onStateChange: vi.fn() })
  session.disconnect.mockClear()
  session.connect.mockRejectedValueOnce(new Error('cancelled'))
  await expect(manager.connectForGateway(server, 'fixture')).rejects.toThrow('cancelled')
  expect(session.disconnect).toHaveBeenCalledWith({ quiet: true })
  expect(manager.hasCachedCredential(server)).toBe(false)
})
