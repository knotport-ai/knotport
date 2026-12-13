import { randomUUID } from 'node:crypto'
import { readFile, realpath, stat } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { expect, it } from 'vitest'
import { z } from 'zod'
import { makeTestBot } from '../../shared/bots/bot.test-fixture'
import {
  BotIdSchema,
  ClientMessageIdSchema,
  ConversationIdSchema
} from '../../shared/conversations/chat-view'
import { AccountIdSchema } from '../../shared/conversations/people'
import { BotHostRegistration } from '../bots/shared-groups/bot-host-registration'
import { chatSyncClient } from '../people/chat/chat-sync-client'
import { publishHostDescriptor } from '../runtime/hosts/platform-probe/host-descriptor'
import type { KnotportRuntimeService } from '../runtime/knotport-runtime'
import {
  _setDesktopOwnerCommandSignerForTests,
  OwnerCommandSigner
} from '../security/owner-command-signer'
import {
  acceptConfirmedMacDesktopAttachment,
  connectMacDesktopAttachment
} from './mac-desktop-attachment'

const manifestPath = process.env.KP116_WINDOW_HTTP_FIXTURE
const sessionSchema = z.object({
  accountId: AccountIdSchema,
  deviceId: z.string().startsWith('dev_'),
  appSignInId: z.string().startsWith('asi_'),
  accessToken: z.string().startsWith('knotport_cs_'),
  refreshToken: z.string().startsWith('knotport_rt_'),
  peerAccountId: AccountIdSchema.optional()
})
const routeSchema = z.object({
  botId: BotIdSchema,
  enrollmentId: z.string().uuid(),
  displayName: z.string().startsWith('Fixture Bot ')
})
const manifestSchema = z.object({
  origin: z.string().regex(/^http:\/\/127\.0\.0\.1:[0-9]+$/),
  hostKeyId: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  accounts: z.object({
    a: sessionSchema,
    b: sessionSchema,
    freshB: sessionSchema,
    foreignB: sessionSchema
  }),
  bots: z.array(routeSchema).length(5),
  botIds: z.array(BotIdSchema).length(5),
  disabledBot: routeSchema
})
type FixtureSession = z.infer<typeof sessionSchema>

async function readManifest(file: string) {
  const path = await realpath(file)
  const directory = dirname(path)
  const key = join(directory, 'fixture-owner.key')
  if (
    !/^\/(?:private\/)?tmp\/kp116-live-attachment\.[A-Za-z0-9]+\/authority$/.test(directory) ||
    basename(path) !== 'fixture-http.json' ||
    (await realpath(key)) !== key
  ) {
    throw new Error('Expected a disposable item 116 fixture directory')
  }
  for (const candidate of [directory, path, key]) {
    const info = await stat(candidate)
    if (info.uid !== process.getuid?.() || (info.mode & 0o077) !== 0) {
      throw new Error('Window integration fixture must be private')
    }
  }
  return { manifest: manifestSchema.parse(JSON.parse(await readFile(path, 'utf8'))), key }
}

it.skipIf(!manifestPath || process.platform !== 'darwin')(
  'confirms, rotates and revokes isolated windows through the real loopback Rust handler',
  async () => {
    if (!manifestPath) {
      throw new Error('Missing disposable authority fixture')
    }
    const { manifest, key } = await readManifest(manifestPath)
    const paths: string[] = []
    const send: typeof fetch = async (input, init) => {
      const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url)
      if (url.origin !== manifest.origin) {
        throw new Error('Desktop fixture may only contact its disposable service')
      }
      paths.push(url.pathname)
      return fetch(url, {
        ...init,
        redirect: 'error',
        signal: init?.signal ?? AbortSignal.timeout(5_000)
      })
    }
    const signer = new OwnerCommandSigner({
      filePath: key,
      legacyFilePath: null,
      secretStore: {
        isEncryptionAvailable: () => true,
        encryptString: (text) => Buffer.from(text),
        decryptString: (data) => data.toString()
      }
    })
    await signer.requireBotHostKey(manifest.hostKeyId)
    _setDesktopOwnerCommandSignerForTests(signer)
    const runtimeId = 'fixture-runtime-original'
    const sourceId = 'fixture-original'
    const enrollment = {
      sourceId,
      hostKeyId: manifest.hostKeyId,
      codeRequirement: 'identifier "fixture.owner"'
    }
    const bots = manifest.bots.map(({ botId, displayName }) =>
      makeTestBot({ id: botId, name: displayName })
    )
    publishHostDescriptor(runtimeId, { installationId: sourceId })
    const ports = {
      getRuntimeId: () => runtimeId,
      bots: { listing: () => ({ bots, botsEnabled: true }) }
    }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: Only listing and runtime ID are used by this fixture.
    const runtime = ports as unknown as KnotportRuntimeService
    const auth = (session: FixtureSession) => ({
      baseUrl: manifest.origin,
      accessToken: session.accessToken
    })
    const registration = new BotHostRegistration(chatSyncClient(send), () => signer)
    const leases: { revoke(): void }[] = []

    function fixtureBearerDeadline(): number {
      // ast-grep-ignore: test-no-wall-clock -- The isolated Rust handler issues real-time leases.
      return Date.now() + 60_000
    }

    function issue(session: FixtureSession, admitted = true) {
      let current = session
      let expiry = fixtureBearerDeadline()
      const peer = {}
      let closed = false
      const channel = {
        verifyPeer: () => (admitted && !closed ? peer : null),
        close: () => {
          closed = true
        }
      }
      const binding = {}
      const owner = acceptConfirmedMacDesktopAttachment({
        channel,
        runtime,
        clientCodeRequirement: 'identifier "fixture.client"',
        currentEnrollment: () => enrollment,
        currentSignIn: () => ({
          binding,
          accountId: current.accountId,
          deviceId: current.deviceId,
          appSignInId: current.appSignInId,
          auth: auth(current),
          accessTokenExpiresAt: expiry
        }),
        registration
      })
      leases.push(owner)
      return {
        ...owner,
        open: () => connectMacDesktopAttachment(enrollment, async () => ({ ...channel, ...owner })),
        update: (session: FixtureSession) => {
          current = session
          expiry = fixtureBearerDeadline()
        }
      }
    }

    async function renewRoutes(session: FixtureSession) {
      for (const bot of manifest.bots) {
        await registration.preview.syncPreviewBot(
          auth(session),
          session.accountId,
          {
            bot_id: bot.botId,
            enrollment_id: bot.enrollmentId,
            retire: false
          },
          undefined,
          false,
          () => true
        )
      }
      const bot = manifest.disabledBot
      await expect(
        registration.preview.syncPreviewBot(
          auth(session),
          session.accountId,
          {
            bot_id: bot.botId,
            enrollment_id: bot.enrollmentId,
            retire: false
          },
          undefined,
          false,
          () => true
        )
      ).rejects.toMatchObject({ errorCode: 'BOT_ID_CONFLICT' })
    }

    function client(session: FixtureSession) {
      return chatSyncClient(send, {
        ownerCommandSigner: signer,
        getAccountId: () => session.accountId,
        getSignerDeviceId: () => session.deviceId
      })
    }

    async function startTurn(
      session: FixtureSession,
      other: FixtureSession,
      conversation: string,
      bot = bots[0]!
    ) {
      const api = client(session)
      const conversationId = ConversationIdSchema.parse(conversation)
      const botId = BotIdSchema.parse(bot.id)
      const sent = await api.sendMessage(auth(session), {
        conversationId,
        clientMessageId: ClientMessageIdSchema.parse(randomUUID()),
        body: `@${bot.name} fixture message`,
        mentions: [{ kind: 'bot', bot_id: botId }]
      })
      const pending = await api.listPendingAgentRuns(auth(session), { deviceId: session.deviceId })
      const runs = pending.filter((entry) => entry.trigger_message_id === sent.id)
      expect(runs).toHaveLength(1)
      const runId = runs[0]!.run_id
      await expect(
        api.claimAgentRun(auth(other), { runId, deviceId: other.deviceId })
      ).rejects.toMatchObject({ statusCode: 403 })
      const claimed = await api.claimAgentRun(auth(session), { runId, deviceId: session.deviceId })
      const args = {
        conversationId,
        kind: 'bot_reply' as const,
        senderBotId: botId,
        runId,
        clientMessageId: ClientMessageIdSchema.parse(randomUUID()),
        leaseToken: claimed.lease_token,
        body: 'Synthetic owner runtime reply'
      }
      return {
        post: () => api.sendMessage(auth(session), args),
        async exactlyOnce() {
          const first = await api.sendMessage(auth(session), args)
          expect(await api.sendMessage(auth(session), args)).toMatchObject({ id: first.id })
          await expect(
            api.sendMessage(auth(session), {
              ...args,
              clientMessageId: ClientMessageIdSchema.parse(randomUUID())
            })
          ).rejects.toMatchObject({ statusCode: 409 })
          expect(
            (await api.listMessages(auth(session), { conversationId })).messages.filter(
              (message) => message.kind === 'bot_reply' && message.id === first.id
            )
          ).toHaveLength(1)
        }
      }
    }

    async function sessionCall(route: 'refresh' | 'logout', session: FixtureSession) {
      const response = await send(`${manifest.origin}/v1/desktop/auth/${route}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ refreshToken: session.refreshToken })
      })
      expect(response.status).toBe(200)
      return response
    }

    const { a, b, freshB, foreignB } = manifest.accounts
    const windowBots = {
      ok: true,
      result: { bots: manifest.botIds.map((id) => expect.objectContaining({ id })) }
    }
    try {
      expect(() => issue(b, false)).toThrow('authenticated')
      expect(paths).toEqual([])
      const aChannel = issue(a)
      const bChannel = issue(b)
      const [windowA, windowB] = await Promise.all([aChannel.open(), bChannel.open()])
      await expect(windowA.call('bots.list', undefined)).resolves.toMatchObject(windowBots)
      await expect(windowB.call('bots.list', undefined)).resolves.toMatchObject(windowBots)
      await expect(issue(freshB).open()).rejects.toThrow('unavailable')
      await expect(issue(foreignB).open()).rejects.toThrow('unavailable')
      const rotation = sessionSchema
        .pick({ accessToken: true, refreshToken: true })
        .parse(await (await sessionCall('refresh', b)).json())
      const rotatedB = { ...b, ...rotation }
      bChannel.update(rotatedB)
      await bChannel.renew()
      await expect(windowB.call('bots.list', undefined)).resolves.toMatchObject(windowBots)
      await Promise.all([renewRoutes(a), renewRoutes(rotatedB)])

      const authA = auth(a)
      const authB = auth(rotatedB)
      const apiA = client(a)
      const apiB = client(rotatedB)
      if (!a.peerAccountId || !rotatedB.peerAccountId) {
        throw new Error('Missing disposable contacts')
      }
      const aDm = await apiA.openDirectConversation(authA, {
        clientOperationId: randomUUID(),
        peerAccountId: a.peerAccountId
      })
      const bDm = await apiB.openDirectConversation(authB, {
        clientOperationId: randomUUID(),
        peerAccountId: rotatedB.peerAccountId
      })
      await (await startTurn(a, rotatedB, aDm.id)).exactlyOnce()
      await (await startTurn(rotatedB, a, bDm.id)).exactlyOnce()
      const group = await apiB.createGroupConversationRaw(authB, {
        kind: 'group',
        client_operation_id: randomUUID(),
        group_title: 'Fixture group from the DM',
        member_account_ids: [rotatedB.peerAccountId],
        bot_ids: [manifest.botIds[0]]
      })
      expect(group.members.some((member) => member.account_id === rotatedB.peerAccountId)).toBe(
        true
      )
      await (await startTurn(rotatedB, a, group.id)).exactlyOnce()
      await apiB.inviteGroupBot(authB, {
        conversationId: group.id,
        botId: manifest.botIds[1]!,
        clientOperationId: randomUUID()
      })
      await (await startTurn(rotatedB, a, group.id, bots[1]!)).exactlyOnce()
      const held = await startTurn(rotatedB, a, group.id, bots[1]!)
      await expect(apiA.listMessages(authA, { conversationId: group.id })).rejects.toMatchObject({
        statusCode: 403
      })
      await expect(apiB.listMessages(authB, { conversationId: aDm.id })).rejects.toMatchObject({
        statusCode: 403
      })
      await sessionCall('logout', rotatedB)
      await expect(bChannel.renew()).rejects.toThrow('unavailable')
      await expect(windowB.call('bots.list', undefined)).rejects.toThrow(
        /authenticated|authorization is unavailable/
      )
      const refusal = await held.post().then(
        () => null,
        (error: unknown) => error
      )
      expect(refusal).toMatchObject({ statusCode: expect.any(Number) })
      const { statusCode } = z.object({ statusCode: z.number() }).parse(refusal)
      expect([401, 403, 409]).toContain(statusCode)
      await aChannel.renew()
      await expect(windowA.call('bots.list', undefined)).resolves.toMatchObject(windowBots)
      const reconnected = await issue(a).open()
      await expect(reconnected.call('bots.list', undefined)).resolves.toMatchObject(windowBots)
    } finally {
      for (const lease of leases) {
        lease.revoke()
      }
      publishHostDescriptor(runtimeId, null)
      _setDesktopOwnerCommandSignerForTests(null)
    }
  },
  50_000
)
