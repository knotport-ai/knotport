import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { HandlerContext } from '../dispatch/dispatch'
import type { RuntimeClient } from '../runtime/client'
import { RuntimeClientError } from '../runtime/connection/types'
import type { PairingDeviceSummary } from '../../shared/remote-runtime/pairing/pairing-device-admin-contract'
import { formatPairingDevices, PAIR_DEVICE_HANDLERS, selectPairedDevice } from './pair-devices'

const PAIRED_AT = Date.UTC(2026, 10, 2, 8, 0, 0)
const SEEN_AT = Date.UTC(2026, 11, 20, 9, 30, 0)
const phone = (
  deviceId: string,
  extra: Partial<PairingDeviceSummary> = {}
): PairingDeviceSummary => ({
  deviceId,
  name: 'iPhone',
  scope: 'mobile',
  pairedAt: PAIRED_AT,
  lastSeenAt: SEEN_AT,
  connected: false,
  ...extra
})
const SAMS = phone('11111111-1111-4111-8111-111111111111', {
  name: 'Sam\u2019s iPhone',
  connected: true,
  transport: 'relay'
})
const FIRST_IPHONE = phone('22222222-2222-4222-8222-222222222222')
const SECOND_IPHONE = phone('33333333-3333-4333-8333-333333333333', { lastSeenAt: null })
const STUDIO: PairingDeviceSummary = {
  deviceId: '44444444-4444-4444-8444-444444444444',
  name: 'Mac Studio',
  scope: 'runtime',
  pairedAt: PAIRED_AT,
  lastSeenAt: SEEN_AT,
  connected: true,
  transport: 'direct'
}
const DEVICES = [SAMS, FIRST_IPHONE, SECOND_IPHONE, STUDIO]

/** A server that holds `devices` and revokes by id, the way pairing.listDevices/revokeDevice do. */
function serverWith(devices: PairingDeviceSummary[], revokeStatus = 'revoked') {
  const held = [...devices]
  const call = vi.fn(async (method: string, params?: { deviceId: string }) => {
    if (method === 'pairing.listDevices') {
      return { id: '1', ok: true, result: { devices: [...held] }, _meta: { runtimeId: 'r' } }
    }
    if (method === 'pairing.revokeDevice') {
      const index = held.findIndex((device) => device.deviceId === params!.deviceId)
      if (index === -1) {
        return { id: '2', ok: true, result: { status: 'not_found' }, _meta: { runtimeId: 'r' } }
      }
      if (revokeStatus === 'revoked') {
        held.splice(index, 1)
      }
      return { id: '2', ok: true, result: { status: revokeStatus }, _meta: { runtimeId: 'r' } }
    }
    throw new Error(`unexpected method ${method}`)
  })
  return { held, call }
}

function context(
  server: ReturnType<typeof serverWith>,
  flags: Record<string, string | boolean>,
  options: { json?: boolean; remote?: boolean } = {}
): HandlerContext {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: these handlers read only `isRemote` and `call`
  const client = {
    isRemote: options.remote === true,
    call: server.call
  } as unknown as RuntimeClient
  return { client, flags: new Map(Object.entries(flags)), cwd: '/', json: options.json === true }
}

let output: ReturnType<typeof vi.spyOn>
const printed = (): string => output.mock.calls.map(([line]) => String(line)).join('\n')
const revoke = PAIR_DEVICE_HANDLERS['pair revoke']!
const list = PAIR_DEVICE_HANDLERS['pair devices']!
const failure = async (run: Promise<void>): Promise<RuntimeClientError> => {
  const error = await run.then(
    () => null,
    (thrown: unknown) => thrown
  )
  if (!(error instanceof RuntimeClientError)) {
    throw new Error('expected the command to fail with a RuntimeClientError')
  }
  return error
}

beforeEach(() => {
  output = vi.spyOn(console, 'log').mockImplementation(() => {})
})
afterEach(() => {
  output.mockRestore()
})

describe('knotport pair devices', () => {
  it('prints a table with id, name, kind, status, transport, pairing time and last seen', () => {
    const [header, ...rows] = formatPairingDevices({ devices: DEVICES }).split('\n')
    expect(header).toMatch(/^ID\s+NAME\s+KIND\s+STATUS\s+TRANSPORT\s+PAIRED\s+LAST SEEN$/)
    expect(rows).toEqual([
      expect.stringMatching(
        /^11111111-\S+\s+Sam\u2019s iPhone\s+mobile\s+online\s+relay\s+2026-11-02T08:00:00.000Z\s+2026-12-20T09:30:00.000Z$/
      ),
      expect.stringMatching(/^22222222-\S+\s+iPhone\s+mobile\s+offline\s+-\s+\S+\s+2026-12-20T/),
      expect.stringMatching(/^33333333-\S+\s+iPhone\s+mobile\s+offline\s+-\s+\S+\s+never$/),
      expect.stringMatching(/^44444444-\S+\s+Mac Studio\s+knotport\s+online\s+direct\s+/)
    ])
  })

  it('reports unknown status for a server that predates connection reporting', () => {
    const { connected: _connected, ...older } = FIRST_IPHONE
    expect(formatPairingDevices({ devices: [older] })).toMatch(/iPhone\s+mobile\s+unknown\s+-/)
  })

  it('escapes control characters a device put in its own name', () => {
    const text = formatPairingDevices({ devices: [phone('id-1', { name: 'evil\u001b[2Jname' })] })
    expect(text).not.toContain('\u001b')
  })

  it('says so when nothing is paired', () => {
    expect(formatPairingDevices({ devices: [] })).toBe('No paired devices or access links.')
  })

  it('returns the server listing unchanged as JSON', async () => {
    const server = serverWith(DEVICES)
    await list(context(server, {}, { json: true }))
    expect(JSON.parse(printed())).toMatchObject({ ok: true, result: { devices: DEVICES } })
  })

  it('is refused through a paired connection before any call', async () => {
    const server = serverWith(DEVICES)
    const error = await failure(list(context(server, {}, { remote: true })))
    expect(error.code).toBe('forbidden')
    expect(server.call).not.toHaveBeenCalled()
  })
})

describe('knotport pair revoke', () => {
  it('resolves an id, then a name only one device has', () => {
    expect(selectPairedDevice(DEVICES, FIRST_IPHONE.deviceId)).toEqual({
      kind: 'listed',
      device: FIRST_IPHONE
    })
    expect(selectPairedDevice(DEVICES, 'Mac Studio')).toEqual({ kind: 'listed', device: STUDIO })
  })

  it('revokes nothing without --yes and prints the confirming command', async () => {
    const server = serverWith(DEVICES)
    const error = await failure(revoke(context(server, { 'device-id': 'Mac Studio' })))
    expect(error.code).toBe('confirmation_required')
    expect(error.message).toContain(`Mac Studio (${STUDIO.deviceId})`)
    expect(error.data).toMatchObject({
      device: STUDIO,
      nextSteps: [`Confirm with \`knotport pair revoke ${STUDIO.deviceId} --yes\`.`]
    })
    expect(server.held).toHaveLength(4)
    expect(server.call).not.toHaveBeenCalledWith('pairing.revokeDevice', expect.anything())
  })

  it('revokes an offline phone by its unique name', async () => {
    const server = serverWith(DEVICES)
    await revoke(context(server, { 'device-id': 'Sam\u2019s iPhone', yes: true }))
    expect(server.call).toHaveBeenLastCalledWith('pairing.revokeDevice', {
      deviceId: SAMS.deviceId
    })
    expect(server.held.map((device) => device.deviceId)).not.toContain(SAMS.deviceId)
    expect(printed()).toBe(`Revoked access for Sam\u2019s iPhone (${SAMS.deviceId}).`)
  })

  it('reports the revoked device as JSON', async () => {
    const server = serverWith(DEVICES)
    await revoke(context(server, { 'device-id': STUDIO.deviceId, yes: true }, { json: true }))
    expect(JSON.parse(printed())).toMatchObject({
      ok: true,
      result: {
        status: 'revoked',
        revoked: { deviceId: STUDIO.deviceId, name: 'Mac Studio', scope: 'runtime' }
      }
    })
  })

  it('refuses a name two phones share, lists both ids, and revokes neither', async () => {
    const server = serverWith(DEVICES)
    const error = await failure(revoke(context(server, { 'device-id': 'iPhone', yes: true })))
    expect(error.code).toBe('ambiguous_device')
    expect(error.message).toContain(FIRST_IPHONE.deviceId)
    expect(error.message).toContain(SECOND_IPHONE.deviceId)
    expect(error.message).toContain('last seen never')
    expect(error.data).toEqual({ matches: [FIRST_IPHONE, SECOND_IPHONE] })
    expect(server.held).toHaveLength(4)

    // The exact id then revokes exactly that phone.
    await revoke(context(server, { 'device-id': SECOND_IPHONE.deviceId, yes: true }))
    expect(server.held.map((device) => device.deviceId)).toEqual([
      SAMS.deviceId,
      FIRST_IPHONE.deviceId,
      STUDIO.deviceId
    ])
  })

  it('fails cleanly for a name nothing has, with or without --yes', async () => {
    const server = serverWith(DEVICES)
    const attempts: Record<string, string | boolean>[] = [
      { 'device-id': 'Pixel' },
      { 'device-id': 'Pixel', yes: true }
    ]
    for (const flags of attempts) {
      const error = await failure(revoke(context(server, flags)))
      expect(error.code).toBe('device_not_found')
      expect(error.message).toContain('knotport pair devices')
    }
    expect(server.held).toHaveLength(4)
  })

  it('fails cleanly for an id nothing has', async () => {
    const server = serverWith(DEVICES)
    const unknownId = '99999999-9999-4999-8999-999999999999'
    const error = await failure(revoke(context(server, { 'device-id': unknownId, yes: true })))
    expect(error.code).toBe('device_not_found')
  })

  it('still reaches an id the listing hides, once confirmed', async () => {
    // A link minted from a paired terminal is revocable by id though `pair devices` omits it.
    const hidden = phone('55555555-5555-4555-8555-555555555555', { name: 'Minted link' })
    const server = serverWith(DEVICES)
    server.held.push(hidden)
    server.call.mockImplementationOnce(async () => ({
      id: '1',
      ok: true,
      result: { devices: DEVICES },
      _meta: { runtimeId: 'r' }
    }))
    await revoke(context(server, { 'device-id': hidden.deviceId, yes: true }))
    expect(server.held).not.toContain(hidden)
    expect(printed()).toBe(`Revoked access for ${hidden.deviceId}.`)
  })

  it('reports an unfinished revocation as a failure', async () => {
    const server = serverWith(DEVICES, 'cleanup_failed')
    const error = await failure(
      revoke(context(server, { 'device-id': STUDIO.deviceId, yes: true }))
    )
    expect(error.code).toBe('device_revoke_failed')
  })

  it('needs an id or name, and is refused through a paired connection', async () => {
    const server = serverWith(DEVICES)
    expect((await failure(revoke(context(server, { yes: true })))).code).toBe('invalid_argument')
    const error = await failure(
      revoke(context(server, { 'device-id': STUDIO.deviceId, yes: true }, { remote: true }))
    )
    expect(error.code).toBe('forbidden')
    expect(server.call).not.toHaveBeenCalled()
  })
})
