import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  cloudGatewayInstallFailure,
  installCloudGateway,
  type CloudGatewayInstallConnection
} from './cloud-gateway-install'

const exec = vi.hoisted(() => vi.fn())
vi.mock('../ssh/remote-exec/remote-exec-command', () => ({
  execCommand: exec,
  isSshCommandExitError: (error: unknown) =>
    typeof error === 'object' && error !== null && 'stdout' in error
}))

let resources = ''
const uploads: string[] = []
const connection = {
  openFileUploadSession: async () => ({
    uploadFile: async (_local: string, remote: string) => void uploads.push(remote),
    close: () => {}
  })
} as unknown as CloudGatewayInstallConnection
const linkLine = `link=${JSON.stringify({ result: { code: 'the-code' } })}`

const install = (over: Partial<Parameters<typeof installCloudGateway>[0]> = {}) => {
  const steps: string[] = []
  const link = vi.fn(async () => ({ ok: true }))
  const done = installCloudGateway({
    connection,
    sshHost: 'gateway.example.com',
    resources,
    progress: (step) => steps.push(step),
    link,
    retryMs: 0,
    ...over
  })
  return { steps, link, done }
}

beforeEach(async () => {
  uploads.length = 0
  exec.mockReset()
  resources = await mkdtemp(join(tmpdir(), 'cloud-gateway-'))
  for (const name of [
    'knotport-server-linux-x64.tar.gz',
    'knotport-guard-linux-x64',
    'cloud-gateway-remote-install.sh'
  ]) {
    await writeFile(join(resources, name), '')
  }
})
afterEach(() => rm(resources, { recursive: true, force: true }))

describe('installing a cloud gateway over SSH', () => {
  it('uploads, installs for the public address and links', async () => {
    exec
      .mockResolvedValueOnce('home=/srv/fixture\nplatform=Linux-x86_64\ndisk=2000\n')
      .mockResolvedValueOnce('')
      .mockResolvedValueOnce(`address=wss://gateway.example.com\n${linkLine}\n`)
    const { steps, link, done } = install()
    expect(await done).toEqual({ address: 'wss://gateway.example.com', reused: false })
    expect(steps).toEqual(['checking', 'uploading', 'installing', 'linking'])
    expect(uploads).toHaveLength(3)
    expect(exec.mock.calls[2][1]).toContain(
      "KNOTPORT_CLOUD_GATEWAY_HTTPS_HOST='gateway.example.com'"
    )
    expect(link).toHaveBeenCalledWith('the-code')
  })

  it('links a gateway that already runs there without touching it', async () => {
    exec.mockResolvedValueOnce(
      `home=/root\nplatform=Linux-x86_64\ndisk=2000\naddress=wss://gw.example.com\n${linkLine}\n`
    )
    const { done } = install({ sshHost: 'alias' })
    expect(await done).toEqual({ address: 'wss://gw.example.com', reused: true })
    expect(uploads).toEqual([])
    expect(exec).toHaveBeenCalledTimes(1)
  })

  it('listens directly on a Tailscale or private address, with sudo answered on standard input', async () => {
    const installed = `address=ws://100.64.1.20:8787\n${linkLine}\n`
    const command = async (probe: string, over: Parameters<typeof install>[0]) => {
      exec.mockReset()
      exec
        .mockResolvedValueOnce(`home=/srv/fixture\nplatform=Linux-x86_64\ndisk=2000\n${probe}`)
        .mockResolvedValueOnce('')
        .mockResolvedValueOnce(installed)
      await install(over).done
      return exec.mock.calls[2] as [unknown, string, { stdin?: AsyncIterable<unknown> }]
    }
    const [, direct, options] = await command('', { sshHost: '100.64.1.20', sudoPassword: 'pw-1' })
    expect(direct).toContain("KNOTPORT_CLOUD_GATEWAY_PRIVATE_HOST='100.64.1.20'")
    expect(direct).toContain('KNOTPORT_CLOUD_GATEWAY_SUDO_STDIN=1')
    expect(direct).not.toContain('pw-1')
    const sent: unknown[] = []
    for await (const part of options.stdin!) {
      sent.push(part)
    }
    expect(sent.join('')).toBe('pw-1\n')

    const [, named] = await command('tailscale=100.64.1.20\nreached=192.168.1.5\n', {
      sshHost: 'box.tail1234.ts.net'
    })
    expect(named).toContain("PRIVATE_HOST='100.64.1.20'")
    const [, local] = await command('reached=192.168.1.5\n', { sshHost: 'box.local' })
    expect(local).toContain("PRIVATE_HOST='192.168.1.5'")
  })

  it('checks for disk space before uploading', async () => {
    exec.mockResolvedValueOnce('home=/srv/fixture\nplatform=Linux-x86_64\ndisk=0\n')
    await expect(install().done).rejects.toMatchObject({ reason: 'disk' })
    expect(uploads).toEqual([])
  })

  it('says why it stopped', async () => {
    exec.mockResolvedValueOnce('home=/srv/fixture\nplatform=Linux-aarch64\n')
    await expect(install().done).rejects.toMatchObject({ reason: 'platform' })

    exec.mockResolvedValueOnce('home=/srv/fixture\nplatform=Linux-x86_64\ndisk=2000\n')
    await expect(install({ sshHost: 'alias' }).done).rejects.toMatchObject({ reason: 'address' })

    exec
      .mockResolvedValueOnce('home=/srv/fixture\nplatform=Linux-x86_64\ndisk=2000\n')
      .mockResolvedValueOnce('')
      .mockImplementationOnce(async (_connection, _command, options) => {
        options.onStderr(
          '[cloud-gateway] This server has 428 MB of memory to spare. Private notes.'
        )
        throw Object.assign(
          new Error('Command "X=1 sh …" failed: [cloud-gateway] 428 MB to spare.\n'),
          { stdout: 'failure=memory\n', exitCode: 1 }
        )
      })
    await expect(install().done).rejects.toMatchObject({
      reason: 'memory',
      message: '428 MB'
    })

    exec.mockResolvedValueOnce(
      `home=/root\nplatform=Linux-x86_64\ndisk=2000\naddress=wss://gw.example.com\n${linkLine}\n`
    )
    await expect(
      install({ link: async () => ({ ok: false, message: 'no answer' }) }).done
    ).rejects.toMatchObject({ reason: 'unreachable' })
  })
})

it('does not start an upload when optional resources or the disk probe are missing', async () => {
  const base = 'home=/srv/fixture\nplatform=Linux-x86_64\n'
  exec.mockResolvedValueOnce(base)
  await expect(install().done).rejects.toMatchObject({ reason: 'disk' })
  exec.mockResolvedValueOnce(`${base}disk=2000\n`)
  await expect(install({ resources: join(resources, 'missing') }).done).rejects.toMatchObject({
    reason: 'package-missing'
  })
  expect(uploads).toEqual([])
})
it('does not return remote command text or choose a different host for a bad explicit address', async () => {
  expect(cloudGatewayInstallFailure(new Error('private notes'))).toEqual({
    ok: false,
    reason: 'failed'
  })
  for (const publicHost of ['bad address', 'box.example.ts.net']) {
    exec.mockResolvedValueOnce(
      'home=/srv/fixture\nplatform=Linux-x86_64\ndisk=2000\nreached=192.168.1.2\n'
    )
    await expect(install({ publicHost }).done).rejects.toMatchObject({ reason: 'address' })
  }
  expect(uploads).toEqual([])
})
