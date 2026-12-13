import { createHash, createPublicKey, verify } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import type {
  BotHostChallenge,
  BotHostOperation
} from '../../../shared/conversations/bot-host-wire'
import { AccountIdSchema } from '../../../shared/conversations/people'
import { BotIdSchema } from '../../../shared/conversations/chat-view'
import { ChatRequestError } from '../../people/chat/chat-sync-client'
import {
  _setDesktopOwnerCommandSignerForTests,
  OwnerCommandSigner
} from '../../security/owner-command-signer'
import { BotHostRegistration } from './bot-host-registration'
import { buildPublicBotRegisterPayload } from './bot-directory-register-payload'
import { PreviewBotAdmissions } from './preview-bot-admissions'
import { createPreviewBotDirectory } from './preview-bot-directory'
import { createPreviewBotHostRoutes } from './preview-bot-host-routes'

const OUTGOING = AccountIdSchema.parse('acct_outgoing')
const INCOMING = AccountIdSchema.parse('acct_incoming')
const AUTH = { baseUrl: 'https://cloud.example.test', accessToken: 'synthetic-session' }
const CHALLENGE_ID = '0c058d3e-6e43-4534-842f-e17198c319b8'
const SWITCH_ID = '3e44c8da-f2f5-459e-9be4-a808aaec8bad'
const EXPIRES = '2026-12-11T12:00:59Z'
const NONCE = 'D'.repeat(43)

it('keeps Preview admission across restart only on the original installation key', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'knotport-preview-admission-'))
  const botId = BotIdSchema.parse('12913c28-6314-4bd3-83ab-c7cc6cb55ac1')
  const newSigner = (name: string) =>
    new OwnerCommandSigner({ filePath: join(folder, name), secretStore: null })
  const file = join(folder, 'admissions.json')
  try {
    const original = new PreviewBotAdmissions(file, () => newSigner('original'))
    await original.record(botId, 'local')
    const restartedSigner = newSigner('original')
    const restarted = new PreviewBotAdmissions(file, () => restartedSigner)
    await restarted.load()
    expect(restarted.list().map(({ botId, state }) => [botId, state])).toEqual([[botId, 'local']])
    const persisted = await readFile(file, 'utf8')
    await writeFile(file, persisted.replace('"state":"local"', '"state":"pending"'))
    const tampered = new PreviewBotAdmissions(file, () => restartedSigner)
    await tampered.load()
    expect(tampered.list()).toEqual([])
    await writeFile(file, persisted)
    const copy = new PreviewBotAdmissions(file, () => newSigner('other'))
    await copy.load()
    expect(copy.list()).toEqual([])
    await expect(copy.admit(botId)).rejects.toThrow('no local creation proof')
    await restarted.admit(botId)
    const enabled = new PreviewBotAdmissions(file, () => restartedSigner)
    await enabled.load()
    expect(enabled.list().map(({ botId, state }) => [botId, state])).toEqual([[botId, 'pending']])
    const enrolled = await readFile(file, 'utf8')
    await writeFile(file, `${enrolled.slice(0, -1)},{"enrollmentId":"invalid"}]`)
    const withMalformedEntry = new PreviewBotAdmissions(file, () => restartedSigner)
    await withMalformedEntry.load()
    expect(withMalformedEntry.list().map(({ botId, state }) => [botId, state])).toEqual([
      [botId, 'pending']
    ])
    await restarted.retire(botId)
    const afterRemove = new PreviewBotAdmissions(file, () => restartedSigner)
    await afterRemove.load()
    expect(afterRemove.list().map(({ botId, state }) => [botId, state])).toEqual([
      [botId, 'retiring']
    ])
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
})

it('keeps other Preview routes available without retiring an absent canonical Bot', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'knotport-preview-routes-'))
  const signer = new OwnerCommandSigner({ filePath: join(folder, 'key'), secretStore: null })
  const legacy = BotIdSchema.parse('17a7c97f-8b07-4d23-8b9f-79c377d7eab0')
  const absent = BotIdSchema.parse('27a7c97f-8b07-4d23-8b9f-79c377d7eab0')
  const refused = BotIdSchema.parse('37a7c97f-8b07-4d23-8b9f-79c377d7eab0')
  const healthy = BotIdSchema.parse('47a7c97f-8b07-4d23-8b9f-79c377d7eab0')
  const calls: string[] = []
  const card = (id: string) =>
    buildPublicBotRegisterPayload({
      id,
      name: 'Fixture bot',
      agent: 'claude',
      avatar: null,
      paused: false
    })
  _setDesktopOwnerCommandSignerForTests(signer)
  try {
    const host: Pick<BotHostRegistration, 'preview'> = {
      preview: {
        inspectPreviewBots: async (_, __, ids) =>
          ids.map((id) => ({
            bot_id: id,
            status: id === absent || id === refused ? 'same_host' : 'unavailable'
          })),
        syncPreviewBot: async (_, __, route) => {
          expect(route.retire).toBe(false)
          calls.push(route.bot_id)
          if (route.bot_id === refused) {
            throw new ChatRequestError(403, 'BOT_HOST_MISMATCH', null, false, null)
          }
        }
      }
    }
    const directory = createPreviewBotDirectory(
      host,
      folder,
      () => [{ id: absent }, { id: refused }],
      () => {}
    )
    const sync = (ids: string[]) =>
      directory.sync(AUTH, OUTGOING, { bots: ids.map(card) }, true, () => true)
    await sync([])
    await directory.admit({ id: absent })
    await directory.admit({ id: refused })
    await directory.record({ id: healthy }, false)
    await directory.admit({ id: healthy })
    await directory.record({ id: legacy }, true)

    expect((await sync([legacy, absent, refused, healthy])).ids).toContain(absent)
    calls.length = 0
    expect(await sync([legacy, refused, healthy])).toEqual({
      ids: [legacy, healthy],
      blockedBy: 'host'
    })
    expect(calls).toEqual([legacy, refused, healthy])
    expect(directory.snapshot().refusedIds).toEqual([refused])
    const oldLedger = JSON.parse(
      await readFile(join(folder, 'preview-bot-admissions.json'), 'utf8')
    )
    expect(oldLedger).toMatchObject([{ botId: legacy, state: 'enrolled' }])
    calls.length = 0
    expect(
      (
        await directory.sync(
          AUTH,
          OUTGOING,
          { bots: [card(legacy), card(refused), { ...card(healthy), access_scope: 'private' }] },
          true,
          () => true
        )
      ).ids
    ).toEqual([legacy])
    expect(calls).toEqual([legacy, refused])
  } finally {
    _setDesktopOwnerCommandSignerForTests(null)
    await rm(folder, { recursive: true, force: true })
  }
})

it('confirms a lost opt-in response against the rollback server using only the exact persisted route', async () => {
  const botId = BotIdSchema.parse('acb29ca4-ebf1-47c8-b4f5-a00dfdef0b12')
  const saved = 'a09bcf9a-70f1-42f6-ae1c-598009d2e32f'
  const neverAccepted = 'b09bcf9a-70f1-42f6-ae1c-598009d2e32f'
  const calls: unknown[] = []
  const host = createPreviewBotHostRoutes(
    {
      enroll_new: async () => {
        throw new Error('Recovery cannot create a Bot')
      },
      sync_enrolled: async (_, __, payload) => {
        calls.push(payload)
        if ('opt_in' in payload) {
          throw new ChatRequestError(400, 'INVALID_REQUEST', null, false, null)
        }
        if (!('retire' in payload) || payload.enrollment_id !== saved) {
          throw new ChatRequestError(403, 'BOT_HOST_MISMATCH', null, false, null)
        }
        return { ...payload, retired: payload.retire }
      }
    },
    async () => {
      throw new Error('Recovery cannot activate an installation')
    }
  )
  const recover = (id: string) =>
    host.syncPreviewBot(
      AUTH,
      OUTGOING,
      { bot_id: botId, enrollment_id: id, retire: false },
      'existing',
      false,
      () => true
    )
  await expect(recover(saved)).resolves.toBeUndefined()
  await expect(recover(neverAccepted)).rejects.toMatchObject({ errorCode: 'BOT_HOST_MISMATCH' })
  expect(calls).toEqual([
    { bot_id: botId, enrollment_id: saved, opt_in: true },
    { bot_id: botId, enrollment_id: saved, retire: false },
    { bot_id: botId, enrollment_id: neverAccepted, opt_in: true },
    { bot_id: botId, enrollment_id: neverAccepted, retire: false }
  ])
})

it('signs the switch grant and consumes it under the incoming confirmed account', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'knotport-bot-host-'))
  try {
    const signer = new OwnerCommandSigner({ filePath: join(folder, 'key'), secretStore: null })
    let challenge: BotHostChallenge | null = null
    let account = OUTGOING
    const operations: { operation: BotHostOperation; payload: unknown }[] = []
    let activated = false
    let outgoingEpoch = '0'
    const host = new BotHostRegistration(
      {
        requestBotHostChallenge: async (_, args) =>
          (challenge = {
            challenge_id: CHALLENGE_ID,
            nonce: NONCE,
            audience: AUTH.baseUrl,
            account_id: account,
            device_id: account === OUTGOING ? 'dev_outgoing' : 'dev_incoming',
            host_key_id: args.host_key_id,
            representation_epoch: activated ? '3' : outgoingEpoch,
            expires_at: EXPIRES
          }),
        applyBotHostOperation: async (_, operation, signed) => {
          const payload = JSON.parse(Buffer.from(signed.payload, 'base64url').toString('utf8'))
          operations.push({ operation, payload })
          if (operation === 'prepare_switch') {
            return { switch_grant_id: SWITCH_ID, expires_at: EXPIRES }
          }
          if (operation === 'sync' && !activated) {
            throw new ChatRequestError(409, 'BOT_REPRESENTATION_CHANGED', null, false, null)
          }
          if (operation === 'activate' && challenge) {
            const key = createPublicKey({
              key: Buffer.concat([
                Buffer.from('302a300506032b6570032100', 'hex'),
                Buffer.from(signer.getOrCreateDeviceSigningPublicKey(), 'base64')
              ]),
              format: 'der',
              type: 'spki'
            })
            const hash = createHash('sha256')
              .update(Buffer.from(signed.payload, 'base64url'))
              .digest('hex')
            const expected = `knotport.bot-host.v1\nhttps://cloud.example.test\nactivate\n${CHALLENGE_ID}\n${NONCE}\n${challenge.host_key_id}\nacct_incoming\ndev_incoming\n2\n${hash}`
            expect(
              verify(null, Buffer.from(expected), key, Buffer.from(signed.signature, 'base64url'))
            ).toBe(true)
            activated = true
            return {}
          }
          return { bots: [], refused_bot_ids: [] }
        }
      },
      () => signer,
      () => Date.parse('2026-12-11T12:00:00Z')
    )
    await host.prepareSwitch(AUTH, OUTGOING, INCOMING, () => true)
    expect(operations).toEqual([])
    expect(host.switchGrantFor(INCOMING)).toBeNull()
    outgoingEpoch = '2'
    await host.prepareSwitch(AUTH, OUTGOING, INCOMING, () => true)
    account = INCOMING
    await host.sync(AUTH, INCOMING, { bots: [] }, true, () => true)
    expect(operations).toEqual([
      { operation: 'prepare_switch', payload: { target_account_id: 'acct_incoming' } },
      { operation: 'sync', payload: { bots: [], removed_bot_ids: [] } },
      { operation: 'activate', payload: { switch_grant_id: SWITCH_ID } },
      { operation: 'sync', payload: { bots: [], removed_bot_ids: [] } }
    ])
    expect(host.switchGrantFor(INCOMING)).toBeNull()
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
})
