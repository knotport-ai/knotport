import { randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { z } from 'zod'
import type { IpcMain, IpcMainInvokeEvent, WebContents } from 'electron'
import { makeTestBot } from '../../shared/bots/bot.test-fixture'
import type { Bot } from '../../shared/bot-types'
import type { RuntimeRpcResponse } from '../../shared/remote-runtime/rpc/runtime-rpc-envelope'
import {
  BotIdSchema,
  CHAT_IPC_CHANNELS as chat,
  ClientMessageIdSchema,
  type ChatResult,
  type GroupConversationView
} from '../../shared/conversations/chat-view'
import { AccountIdSchema } from '../../shared/conversations/people'
import { _resetSecretStoreForTests, setSecretStore } from '../../shared/secure-storage/secret-store'
import {
  registeredDirectChatBots,
  resolveDirectMentionsForSend
} from '../../renderer/src/components/people/direct-chat-bot-mention-resolve'
import { BotHostRegistration } from '../bots/shared-groups/bot-host-registration'
import { registerAttachedDesktopRuntimeIpc } from '../ipc/attached-desktop-runtime'
import type * as DeviceRegistration from '../knotport-profiles/cloud-auth/profile-cloud-device-registration'
import { getKnotportCloudAuthConfig } from '../knotport-profiles/cloud-auth/profile-cloud-auth-config'
import { loadOrCreateProfileIndex } from '../knotport-profiles/profile-index-store'
import { linkKnotportProfileToCloud } from '../knotport-profiles/cloud-auth/profile-cloud-index'
import { saveKnotportCloudSession } from '../knotport-profiles/cloud-session/profile-cloud-session-store'
import { enrolledMacDesktopWindowProfile } from '../startup/mac-desktop-window-profile'
import { parseMacDesktopInstallationPolicy } from '../startup/mac-desktop-installation-enrollment'
import {
  exchangeKnotportCloudAuthCode,
  refreshKnotportCloudSession,
  revokeKnotportCloudSession
} from '../knotport-profiles/cloud-auth/profile-cloud-client'
import {
  commitCloudSessionRotation,
  readCloudSession,
  signInCloudSession,
  signOutCloudSession,
  takeCloudSessionTicket
} from '../knotport-profiles/cloud-session/profile-cloud-session-owner'
import { setMainHttpClient } from '../network/http-client'
import { inProcessChatStoreSession } from '../people/chat/chat-store.test-fixture'
import { chatSyncClient } from '../people/chat/chat-sync-client'
import { publishHostDescriptor } from '../runtime/hosts/platform-probe/host-descriptor'
import type { KnotportRuntimeService } from '../runtime/knotport-runtime'
import {
  _setDesktopOwnerCommandSignerForTests,
  OwnerCommandSigner
} from '../security/owner-command-signer'
import {
  approveFixtureBrowser,
  disposableFixturePaths,
  monitorFixtureChallenges,
  openFixtureDm,
  expectFixtureReply,
  expectOriginalRoster,
  expectReopenedBotList,
  readyFixtureChat,
  verifySharedPrimaryDm,
  expectLateSendDenied,
  type HeldConversationRead
} from './attached-people-http.test-fixture'
import { openAttachedPeopleWindow } from './attached-people'
import { bindDesktopOwnerWindowLease } from './desktop-owner-window'
import { cloudProfileWindowSignIn, createDesktopWindowAuthority } from './desktop-window-authority'
import { createDesktopWindowRepresentations } from './desktop-window-representation'
import { desktopWindowSecondarySignIn } from './desktop-window-secondary-sign-in'
import { acceptConfirmedMacDesktopAttachment } from './mac-desktop-attachment'
import {
  connectMacDesktopAttachment,
  detachMacDesktopSignIn
} from './mac-desktop-attachment-client'

vi.mock('../knotport-profiles/cloud-auth/profile-cloud-device-registration', async (load) => {
  const actual = await load<typeof DeviceRegistration>()
  const { getDesktopOwnerCommandSigner } = await import('../security/owner-command-signer')
  return {
    ...actual,
    knotportCloudDeviceRegistration: (
      code: Parameters<typeof actual.knotportCloudDeviceRegistration>[0],
      _signer?: Parameters<typeof actual.knotportCloudDeviceRegistration>[1],
      canonicalHostKeyId?: string
    ) =>
      actual.knotportCloudDeviceRegistration(
        code,
        getDesktopOwnerCommandSigner(),
        canonicalHostKeyId
      )
  }
})

const fixturePath = process.env.KP116_WINDOW_HTTP_FIXTURE
const issuer = process.env.KP116_WINDOW_HTTP_CODE_ISSUER
const primaryJoinScenario = process.env.KP116_WINDOW_HTTP_PRIMARY_JOIN === '1'
const manifestSchema = z.object({
  origin: z.string().regex(/^http:\/\/127\.0\.0\.1:\d+$/),
  hostKeyId: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  bots: z
    .array(z.object({ botId: BotIdSchema, enrollmentId: z.uuid(), displayName: z.string() }))
    .length(5),
  accounts: z.object({
    a: z.object({ peerAccountId: AccountIdSchema, accountId: AccountIdSchema }),
    b: z.object({ peerAccountId: AccountIdSchema, accountId: AccountIdSchema }),
    c: z.object({ peerAccountId: AccountIdSchema, accountId: AccountIdSchema }).optional()
  })
})
const codeSchema = z.object({
  code: z.string().startsWith('knotport_ac_'),
  codeVerifier: z.string().startsWith('fixture_pkce_'),
  redirectUri: z.string()
})

it.skipIf(!fixturePath || process.platform !== 'darwin')(
  primaryJoinScenario
    ? 'joins the original account and keeps replacement slots isolated'
    : 'admits an unlisted browser account and fences its original Bot routes on logout',
  async () => {
    const { file, root, codesFile, key } = await disposableFixturePaths(fixturePath)
    const manifest = manifestSchema.parse(JSON.parse(await readFile(file, 'utf8')))
    const codes = z
      .object({ a: codeSchema, b: codeSchema })
      .parse(JSON.parse(await readFile(codesFile, 'utf8')))
    const configured = getKnotportCloudAuthConfig(
      {
        KNOTPORT_CLOUD_API_URL: manifest.origin,
        KNOTPORT_CLOUD_CLIENT_ID: 'knotport-desktop'
      },
      false,
      false
    )
    if (!configured.configured) {
      throw new Error('Missing disposable cloud configuration')
    }
    const config = configured.config
    const sealing = {
      isEncryptionAvailable: () => true,
      encryptString: (text: string) => Buffer.from(text),
      decryptString: (bytes: Buffer) => bytes.toString(),
      describeSealing: () => ({ kind: 'os-keychain' as const }),
      describeProtectionGap: () => null
    }
    setSecretStore(sealing)
    let hold: HeldConversationRead | undefined
    let expireNextExchange = false
    const posted: string[] = []
    setMainHttpClient({
      proxySession: () => null,
      fetch: async (url, init) => {
        const parsed = new URL(url)
        if (parsed.origin !== manifest.origin) {
          throw new Error('Non-fixture HTTP request refused')
        }
        if (init?.method === 'POST') {
          posted.push(parsed.pathname)
        }
        const reply = await fetch(url, { ...init, redirect: 'error' })
        if (expireNextExchange && parsed.pathname === '/v1/desktop/auth/session') {
          expireNextExchange = false
          const body: unknown = await reply.json()
          const response = z.object({}).passthrough().parse(body)
          return Response.json({ ...response, expiresAt: 1 }, { status: reply.status })
        }
        if (hold?.path === parsed.pathname && init?.method === 'GET') {
          const pending = hold
          hold = undefined
          pending.reached()
          await pending.release
        }
        return reply
      }
    })
    const signer = new OwnerCommandSigner({
      filePath: key,
      legacyFilePath: null,
      secretStore: sealing
    })
    await signer.requireBotHostKey(manifest.hostKeyId)
    _setDesktopOwnerCommandSignerForTests(signer)
    const source = { sourceId: 'fixture-original-owner', runtimeId: 'fixture-original-runtime' }
    publishHostDescriptor(source.runtimeId, { installationId: source.sourceId })
    const bots = manifest.bots.map((row) => makeTestBot({ id: row.botId, name: row.displayName }))
    let fixtureRunning = true
    const runtimePorts = {
      getRuntimeId: () => source.runtimeId,
      bots: { enabled: () => true, list: () => bots, listing: () => ({ bots, botsEnabled: true }) },
      requireStore: () => ({ getSettings: () => ({}) }),
      onClientEvent: () => () => {}
    }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: Only the listed owner runtime ports are used.
    const runtime = runtimePorts as unknown as KnotportRuntimeService
    const challengeMonitor = monitorFixtureChallenges()
    const cloud = chatSyncClient(challengeMonitor.fetch)
    let failDetach = false
    let rotateOnAttach: (() => Promise<void>) | undefined
    let loseAttachReply = false
    const hostChanges: string[] = []
    const requestHost = cloud.requestBotHostChallenge
    cloud.requestBotHostChallenge = async (...args) => {
      const challenge = await requestHost(...args)
      if (args[1].operation === 'attach' && rotateOnAttach) {
        const rotate = rotateOnAttach
        rotateOnAttach = undefined
        await rotate()
      }
      return challenge
    }
    const sendHost = cloud.applyBotHostOperation
    cloud.applyBotHostOperation = async (...args) => {
      if (args[1] === 'attach' || args[1] === 'detach') {
        hostChanges.push(args[1])
      }
      if (failDetach && args[1] === 'detach') {
        throw new Error('Fixture detach unavailable')
      }
      const result = await sendHost(...args)
      if (loseAttachReply && args[1] === 'attach') {
        loseAttachReply = false
        throw new Error('Fixture lost the accepted attach response')
      }
      return result
    }
    const registration = new BotHostRegistration(cloud, () => signer)
    const representations = createDesktopWindowRepresentations(registration)
    const closures: (() => void)[] = []
    const turns: string[] = []
    let wakeA: (() => Promise<void> | undefined) | undefined
    const channels = new Map<string, Parameters<IpcMain['handle']>[1]>()
    const ipc = registerAttachedDesktopRuntimeIpc({
      handle: (name, handler) => {
        channels.set(name, handler)
      },
      on: vi.fn()
    })

    async function session(role: 'a' | 'b' | 'c', mode?: 'primary' | 'replacement') {
      const primary = mode === 'primary'
      const browserFlow = Boolean(issuer) && (primary || role !== 'a')
      const initialIndex = loadOrCreateProfileIndex(root)
      const account = manifest.accounts[role]
      if (!account) {
        throw new Error('Missing selected fixture account')
      }
      const { accountId } = account
      const release = { identifier: 'fixture.owner', teamId: 'SYNTHETIC0', cdHash: 'a'.repeat(40) }
      const verifier = { ...release, identifier: 'fixture.verifier' }
      const admittedWindow = {
        slot: 'browser-window',
        executable: join(root, 'fixture-client'),
        release: { ...release, identifier: 'fixture.client' },
        verifier,
        secondarySignIn: true,
        browserApproved: true
      } as const
      const primaryWindow = {
        ...admittedWindow,
        slot: 'primary-window',
        primaryJoin: true
      } as const
      const chosenWindow = primary ? primaryWindow : admittedWindow
      const policy = parseMacDesktopInstallationPolicy({
        version: 1,
        uid: process.getuid?.(),
        original: {
          executable: join(root, 'fixture-owner'),
          userDataPath: root,
          hostKeyId: manifest.hostKeyId,
          sourceId: source.sourceId,
          release,
          verifier
        },
        windows: [admittedWindow, primaryWindow]
      })
      const openAdmittedProfile = () =>
        enrolledMacDesktopWindowProfile(policy, chosenWindow, manifest.origin, () => fixtureRunning)
      const admitted = browserFlow ? await openAdmittedProfile() : undefined
      if (admitted) {
        const primaryId = manifest.accounts.a.accountId
        expect(admitted.allowsAccount({ userId: primaryId, cloudProfileId: primaryId })).toBe(
          primary
        )
      }
      const profileSession = admitted?.profile ?? {
        userDataPath: root,
        profileId: role === 'a' ? initialIndex.activeProfileId : `fixture-${role}`,
        baseUrl: manifest.origin,
        currentLink: () => ({ userId: accountId, cloudProfileId: accountId })
      }
      const { profileId: profile, userDataPath: sessionRoot } = profileSession
      const enrollment = {
        ...source,
        codeRequirement: 'fixture-original',
        hostKeyId: manifest.hostKeyId
      }
      let approve = true
      let cancelInBrowser = false
      let callback: Promise<Response> | undefined
      let browserStarts = 0
      let browserAccount = role
      const secondary = admitted
        ? desktopWindowSecondarySignIn({
            config,
            profile: profileSession,
            allowsAccount: admitted.allowsAccount,
            hostKeyId: manifest.hostKeyId,
            isCurrent: admitted.isCurrent,
            async openBrowser(url) {
              browserStarts++
              const approved = await approveFixtureBrowser({
                url,
                issuer,
                actor: browserAccount,
                cancelled: cancelInBrowser
              })
              callback = approved.response
            }
          })
        : undefined
      const dial = async (registry = representations, trustedPeer = true) => {
        const binding = {}
        let live = true
        const closes = new Set<() => void>()
        const channel = {
          verifyPeer: () => (live && trustedPeer ? binding : null),
          close: () => {
            if (!live) {
              return
            }
            live = false
            for (const close of closes) {
              close()
            }
          },
          onClose: (close: () => void) => {
            closes.add(close)
            return () => closes.delete(close)
          }
        }
        return {
          ...channel,
          ...acceptConfirmedMacDesktopAttachment({
            channel,
            runtime,
            currentEnrollment: () => enrollment,
            clientCodeRequirement: 'fixture-client',
            profileSession: browserFlow ? (await openAdmittedProfile()).profile : profileSession,
            registration,
            representations: registry,
            secondary
          })
        }
      }
      const rotate = async () => {
        const ticket = takeCloudSessionTicket(profile, sessionRoot)
        const stored = readCloudSession(profile, sessionRoot)
        if (stored.status !== 'found') {
          throw new Error('Fixture session missing')
        }
        const rotated = await refreshKnotportCloudSession(config, stored.session)
        expect(rotated.confirmedSession).toEqual(stored.session.confirmedSession)
        expect(
          commitCloudSessionRotation(profile, sessionRoot, ticket, stored.session, rotated)
        ).toBeTruthy()
      }
      let connected: Awaited<ReturnType<typeof connectMacDesktopAttachment>> | undefined
      if (browserFlow && (primary || mode === 'replacement')) {
        const start = () =>
          connectMacDesktopAttachment(
            enrollment,
            () => dial(),
            false,
            async () => true,
            primary
          )
        if (primary) {
          browserAccount = 'b'
          await expect(start()).rejects.toThrow()
          await (await callback)?.text()
          expect(readCloudSession(profile, sessionRoot).status).toBe('missing')
          browserAccount = 'a'
        } else {
          await expect(connectMacDesktopAttachment(enrollment, () => dial())).rejects.toThrow()
        }
        const before = [...hostChanges]
        connected = await start()
        closures.push(() => connected?.close?.())
        expect(await (await callback)?.text()).toContain('Signed in to Knotport')
        expect(profileSession.currentLink()?.userId).toBe(accountId)
        if (primary) {
          expect(hostChanges).toEqual(before)
        }
      } else if (browserFlow) {
        expect(initialIndex.profiles.every(({ cloud }) => cloud?.userId !== accountId)).toBe(true)
        const requests = posted.length
        await expect(
          connectMacDesktopAttachment(enrollment, () => dial(representations, false))
        ).rejects.toThrow()
        expect(posted).toHaveLength(requests)
        approve = false
        await expect(
          connectMacDesktopAttachment(
            enrollment,
            () => dial(),
            false,
            async () => approve
          )
        ).rejects.toThrow('cancelled')
        expect(readCloudSession(profile, sessionRoot).status).toBe('missing')
        approve = true
        const startB = () =>
          connectMacDesktopAttachment(
            enrollment,
            () => dial(),
            false,
            async () => approve
          )
        const restart = () =>
          connectMacDesktopAttachment(enrollment, () =>
            dial(createDesktopWindowRepresentations(registration))
          )
        expireNextExchange = true
        cancelInBrowser = true
        await expect(startB()).rejects.toThrow()
        await (await callback)?.text()
        expect(readCloudSession(profile, sessionRoot).status).toBe('missing')
        cancelInBrowser = false
        await expect(startB()).rejects.toThrow()
        expect(readCloudSession(profile, sessionRoot).status).toBe('missing')
        await (await callback)?.text()
        rotateOnAttach = rotate
        await expect(startB()).rejects.toThrow()
        await expect(restart()).rejects.toThrow()
        await (await callback)?.text()
        loseAttachReply = true
        await expect(startB()).rejects.toThrow()
        await expect(restart()).rejects.toThrow()
        await (await callback)?.text()
        await detachMacDesktopSignIn(enrollment, () => dial())
        const admitted = await connectMacDesktopAttachment(
          enrollment,
          () => dial(),
          false,
          async () => approve
        )
        admitted.close?.()
        expect(await (await callback)?.text()).toContain('Signed in to Knotport')
        expect(loadOrCreateProfileIndex(root)).toEqual(initialIndex)
        expect(profile).not.toBe(initialIndex.activeProfileId)
        expect(profileSession.currentLink()?.userId).toBe(accountId)
        const stored = readCloudSession(profile, sessionRoot)
        if (stored.status !== 'found') {
          throw new Error('Unlisted account session was not saved')
        }
        const other = await enrolledMacDesktopWindowProfile(
          policy,
          { ...admittedWindow, slot: 'another-window' },
          manifest.origin,
          () => fixtureRunning
        )
        const otherProfile = loadOrCreateProfileIndex(other.profile.userDataPath).activeProfileId
        const cloud = loadOrCreateProfileIndex(sessionRoot).profiles.find(
          ({ id }) => id === profile
        )?.cloud
        if (!cloud) {
          throw new Error('Unlisted account was not linked in its vault')
        }
        linkKnotportProfileToCloud(otherProfile, cloud, other.profile.userDataPath)
        saveKnotportCloudSession(otherProfile, other.profile.userDataPath, stored.session, {
          requireSealed: true
        })
        expect(cloudProfileWindowSignIn(profileSession)()?.accountId).toBe(accountId)
        expect(cloudProfileWindowSignIn(other.profile)()).toBeNull()
        expect(browserStarts).toBe(5)
        const confirmation = vi.fn(async () => false)
        const reconnect = await connectMacDesktopAttachment(
          enrollment,
          () => dial(createDesktopWindowRepresentations(registration)),
          false,
          confirmation
        )
        reconnect.close?.()
        expect(confirmation).not.toHaveBeenCalled()
      } else {
        if (role === 'c') {
          throw new Error('C requires disposable browser approval')
        }
        const exchange = await exchangeKnotportCloudAuthCode(config, {
          ...codes[role],
          localProfileId: profile,
          nonce: randomUUID(),
          state: randomUUID()
        })
        expect(exchange.confirmedSession?.accountId).toBe(accountId)
        expect(exchange.confirmedSession?.deviceId).toBeTruthy()
        expect(exchange.confirmedSession?.appSignInId).toBeTruthy()
        signInCloudSession(profile, sessionRoot, exchange)
        if (role === 'a') {
          linkKnotportProfileToCloud(profile, exchange.cloud, sessionRoot)
        }
      }
      const read = cloudProfileWindowSignIn(profileSession)
      const authority = createDesktopWindowAuthority({
        source,
        hostKeyId: manifest.hostKeyId,
        currentSignIn: read,
        isAdmitted: () => fixtureRunning,
        registration
      })
      const verified = read()
      if (!verified) {
        throw new Error('Sealed fixture sign-in unavailable')
      }
      if (role === 'b' && !browserFlow) {
        await expect(authority.confirm()).rejects.toThrow('unavailable')
        expect(await representations.change('attach', manifest.hostKeyId, read)).toMatch(
          /^[1-9][0-9]*$/
        )
      }
      const open = async () => {
        const grant = createDesktopWindowAuthority({
          source,
          hostKeyId: manifest.hostKeyId,
          currentSignIn: () => {
            const current = read()
            return current &&
              representations.permits(verified) &&
              (!browserFlow || current.reconnectEpoch)
              ? current
              : null
          },
          isAdmitted: () => fixtureRunning,
          registration
        })
        await grant.confirm()
        const window = bindDesktopOwnerWindowLease(
          runtime,
          () => {},
          grant.currentLease,
          grant.currentLease()
        )
        const people = openAttachedPeopleWindow({
          runtime,
          registration,
          profileDirectory: root,
          currentAccess: grant.currentAccess,
          primaryJoin: primary,
          wakePrimaryBotRuns: (account) => {
            if (account === manifest.accounts.a.accountId) {
              void wakeA?.()
            }
          },
          enrolledRoutes: async () => manifest.bots,
          openStore: (account) => inProcessChatStoreSession(account),
          runtimeAdapter: {
            async runTurn(input) {
              turns.push(`${role}:${input.conversationId}`)
              return { replyText: 'Fixture Bot reply' }
            },
            async stopSession() {}
          }
        })
        if (role === 'a' && !primary) {
          wakeA = people.wakeBotRuns
        }
        window.bindPeople(people)
        const emitter = Object.assign(new EventEmitter(), {
          mainFrame: {},
          isDestroyed: () => false,
          send: vi.fn()
        })
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: Isolated main-frame sender fixture.
        const contents = emitter as unknown as WebContents
        ipc.bindWindow(contents, window)
        const close = () => emitter.emit('destroyed')
        closures.push(close)
        const invoke = async <T>(channel: string, input?: unknown): Promise<T> => {
          const handler = channels.get(channel)
          if (!handler) {
            throw new Error('Fixture People invocation failed')
          }
          // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: Only native sender fields used by the handler.
          const event = { sender: contents, senderFrame: contents.mainFrame } as IpcMainInvokeEvent
          // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: The chosen IPC channel supplies its response type.
          return (await handler(event, input)) as T
        }
        return { invoke, close, grant }
      }
      return {
        open,
        rotate,
        connection: connected,
        profile: profileSession,
        async restart() {
          return connectMacDesktopAttachment(
            enrollment,
            () => dial(createDesktopWindowRepresentations(registration)),
            false,
            undefined,
            primary
          )
        },
        async detach() {
          if (primary) {
            const before = [...hostChanges]
            await detachMacDesktopSignIn(enrollment, () => dial())
            expect(hostChanges).toEqual(before)
            return
          }
          if (!browserFlow) {
            return representations.change('detach', manifest.hostKeyId, read)
          }
          failDetach = true
          try {
            await expect(detachMacDesktopSignIn(enrollment, () => dial())).rejects.toThrow()
            await expect(
              connectMacDesktopAttachment(enrollment, () =>
                dial(createDesktopWindowRepresentations(registration))
              )
            ).rejects.toThrow()
          } finally {
            failDetach = false
          }
          return detachMacDesktopSignIn(enrollment, () => dial())
        },
        async logout() {
          const stored = readCloudSession(profile, sessionRoot)
          signOutCloudSession(profile, sessionRoot)
          if (stored.status === 'found') {
            await revokeKnotportCloudSession(config, stored.session)
          }
        }
      }
    }

    try {
      const a = await session('a')
      const originalIndex = loadOrCreateProfileIndex(root)
      const readPrimarySession = () => readCloudSession(originalIndex.activeProfileId, root)
      const primarySession = readPrimarySession()
      const preview = issuer && primaryJoinScenario ? await session('a', 'primary') : undefined
      const b = await session('b', primaryJoinScenario ? 'replacement' : undefined)
      expect(readPrimarySession()).toEqual(primarySession)
      expect(loadOrCreateProfileIndex(root)).toEqual(originalIndex)
      const [windowA, windowB] = await Promise.all([a.open(), b.open()])
      const expected = manifest.bots.map((bot) => bot.botId)
      if (preview?.connection) {
        closures.push(await expectReopenedBotList(preview.connection, preview.restart, expected))
      }
      const first = (await readyFixtureChat(windowA)).botDirectory?.registeredLocalIds ?? []
      const catalog = await windowA.invoke<RuntimeRpcResponse<{ bots: Bot[] }>>('runtime:call', {
        method: 'bots.list'
      })
      if (!catalog.ok) {
        throw new Error('Original fixture Bot catalog unavailable')
      }
      expect(registeredDirectChatBots([], first)).toEqual([])
      const originalBots = registeredDirectChatBots(catalog.result.bots, first)
      expect(originalBots.map((bot) => bot.id)).toEqual(expected)
      expect((await readyFixtureChat(windowB)).botDirectory?.registeredLocalIds).toEqual(expected)
      await b.rotate()
      await windowB.grant.confirm()
      const openDm = (window: typeof windowA, role: 'a' | 'b') =>
        openFixtureDm(window, manifest.accounts[role].peerAccountId)
      const [dmA, dmB] = await Promise.all([openDm(windowA, 'a'), openDm(windowB, 'b')])
      const previewA = preview ? await preview.open() : undefined
      await verifySharedPrimaryDm(
        previewA,
        (window) => openDm(window, 'a'),
        dmA.id,
        dmB.id,
        expected
      )
      await expect(windowA.invoke(chat.history, { conversationId: dmB.id })).rejects.toThrow()
      await expect(windowB.invoke(chat.history, { conversationId: dmA.id })).rejects.toThrow()
      const bot = manifest.bots[0]!
      const groupWindow = previewA ?? windowB
      const groupPeer = manifest.accounts[previewA ? 'a' : 'b'].peerAccountId
      const group = await groupWindow.invoke<ChatResult<GroupConversationView>>(chat.createGroup, {
        title: 'Fixture DM contact group',
        memberAccountIds: [groupPeer],
        botMembers: [{ botId: bot.botId, displayName: bot.displayName, agentKind: 'claude' }]
      })
      if (!group.ok) {
        throw new Error('Fixture group did not open')
      }
      expect(group.value.members.some((member) => member.accountId === groupPeer)).toBe(true)
      const invited = await groupWindow.invoke<ChatResult<GroupConversationView>>(
        chat.inviteGroupBot,
        {
          conversationId: group.value.id,
          botId: expected[1]
        }
      )
      expect(invited.ok).toBe(true)
      await windowA.invoke(chat.inviteGroupBot, { conversationId: dmA.id, botId: bot.botId })
      await windowB.invoke(chat.inviteGroupBot, { conversationId: dmB.id, botId: bot.botId })
      const text = `@${bot.displayName} fixture mention`
      const typed = resolveDirectMentionsForSend({
        trimmed: text,
        pendingMentions: [],
        conversation: dmA,
        ownBots: originalBots,
        accountId: manifest.accounts.a.accountId
      })
      expect(typed?.[0]).toMatchObject({ botId: bot.botId })
      const selected = resolveDirectMentionsForSend({
        trimmed: text,
        pendingMentions: [{ kind: 'bot', botId: bot.botId }],
        conversation: dmB,
        ownBots: originalBots,
        accountId: (await readyFixtureChat(windowB)).accountId
      })
      expect(selected?.[0]).toMatchObject({ botId: bot.botId })
      for (const [window, id, mentions, groupChat, count] of [
        [previewA ?? windowA, dmA.id, typed, false, 1],
        [windowB, dmB.id, selected, false, 1],
        [groupWindow, group.value.id, selected, true, 1],
        [groupWindow, group.value.id, [{ kind: 'bot', botId: expected[1] }], true, 2]
      ] as const) {
        const mention = mentions?.find((item) => item.kind === 'bot')
        const pickedBot = originalBots.find((entry) => entry.id === mention?.botId)
        await expectFixtureReply({
          window,
          conversationId: id,
          mentions,
          text: `@${pickedBot?.name ?? bot.displayName} fixture mention ${count}`,
          groupChat,
          count,
          turns
        })
      }
      if (previewA && preview) {
        await previewA.grant.confirm()
        await expectLateSendDenied({
          window: previewA,
          conversationId: dmA.id,
          text,
          posted,
          hold: (read) => {
            hold = read
          },
          detach: preview.detach
        })
        await expect(preview.restart()).rejects.toThrow()
        expect((await openDm(windowA, 'a')).id).toBe(dmA.id)
      }
      const staleB = cloudProfileWindowSignIn(b.profile)()
      await windowB.grant.confirm()
      await windowA.grant.confirm()
      await expectLateSendDenied({
        window: windowB,
        conversationId: dmB.id,
        text,
        posted,
        hold: (read) => {
          hold = read
        },
        detach: b.detach
      })
      await expect(
        windowB.invoke(chat.send, {
          conversationId: dmB.id,
          clientId: ClientMessageIdSchema.parse(randomUUID()),
          text
        })
      ).rejects.toThrow('unavailable')
      await expect(b.open()).rejects.toThrow('unavailable')
      if (!primaryJoinScenario) {
        await b.logout()
      }
      if (primaryJoinScenario && manifest.accounts.c && issuer && staleB) {
        const c = await session('c', 'replacement')
        const windowC = await c.open()
        expect((await readyFixtureChat(windowC)).accountId).toEqual(manifest.accounts.c.accountId)
        await expect(windowC.invoke(chat.history, { conversationId: dmB.id })).rejects.toThrow()
        expect((await readyFixtureChat(windowA)).accountId).toEqual(manifest.accounts.a.accountId)
        await c.detach()
        const bAgain = await session('b', 'replacement')
        const joinedB = await bAgain.open()
        expect((await openDm(joinedB, 'b')).id).toBe(dmB.id)
        const freshB = cloudProfileWindowSignIn(bAgain.profile)()
        expect(freshB?.appSignInId).not.toBe(staleB.appSignInId)
        await expect(
          registration.confirmWindowRepresentation(
            staleB.auth,
            { ...staleB, hostKeyId: manifest.hostKeyId, epoch: staleB.reconnectEpoch },
            () => true
          )
        ).rejects.toThrow()
      }
      await expectOriginalRoster(windowA, expected, primaryJoinScenario ? undefined : a.open)
    } catch (error) {
      challengeMonitor.rethrow(error)
    } finally {
      fixtureRunning = false
      closures.forEach((close) => close())
      publishHostDescriptor(source.runtimeId, null)
      _setDesktopOwnerCommandSignerForTests(null)
      _resetSecretStoreForTests()
      setMainHttpClient(null)
    }
  },
  35_000
)
