import { EventEmitter } from 'node:events'
import { expect, it, vi } from 'vitest'
import { BotSchema } from '../../../shared/bot-types'
import type { AgentSessionHistoryResult } from '../../../shared/agent-session/agent-session-wire'
import type { AgentJournalRenderItem } from '../../../shared/agent-session/journal/agent-session-journal-types'
import { getDefaultOnboardingState } from '../../../shared/onboarding/onboarding-defaults'
import { getDefaultWorkspaceSession } from '../../../shared/knotport-profiles/constants'
import { folderWorkspaceKey } from '../../../shared/workspace/identity/workspace-scope'
import type { RuntimeClientEvent } from '../../../shared/remote-runtime/session-graph/runtime-client-events'
import {
  DesktopOwnerWindowConnection,
  type AttachedDesktopOwner,
  type DesktopOwnerWindowAuthorization
} from '../../core-desktop/desktop-owner-window'
import { setStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { publishHostDescriptor } from '../../runtime/hosts/platform-probe/host-descriptor'
import type { KnotportRuntimeService } from '../../runtime/knotport-runtime'
import {
  hostCalls,
  hostStub
} from '../../runtime/rpc/methods/structured-sessions/protocol/structured-agent-session-rpc.test-fixture'
import { beginDesktopProcessLaunch } from '../desktop-process-launch'
import { shouldQuitWhenAllWindowsClosed } from '../quit/window-all-closed-quit-policy'
import { startAttachedMainWindow } from './attached-main-window'

const native = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, args: unknown) => unknown>(),
  events: new Map<string, (event: unknown, args: unknown) => void>(),
  whenReady: vi.fn(async (): Promise<void> => undefined),
  create: vi.fn(),
  load: vi.fn()
}))

vi.mock('electron', () => ({
  app: { whenReady: native.whenReady },
  ipcMain: {
    handle: (name: string, handler: (event: unknown, args: unknown) => unknown) => {
      if (native.handlers.has(name)) {
        throw new Error('Already registered')
      }
      native.handlers.set(name, handler)
    },
    on: (name: string, listener: (event: unknown, args: unknown) => void) => {
      native.events.set(name, listener)
    }
  }
}))
vi.mock('../../window/createMainWindow', () => ({
  createMainWindow: native.create,
  loadMainWindow: native.load
}))

class TestContents extends EventEmitter {
  readonly mainFrame = {}
  readonly deliveries: { channel: string; payload: unknown }[] = []
  private closed = false

  isDestroyed = () => this.closed

  send(channel: string, payload: unknown): void {
    this.deliveries.push({ channel, payload })
  }

  close(): void {
    this.closed = true
    this.emit('destroyed')
  }

  async invoke(channel: string, args: unknown, senderFrame = this.mainFrame) {
    const handler = native.handlers.get(channel)
    if (!handler) {
      throw new Error(`No handler for ${channel}`)
    }
    return handler({ sender: this, senderFrame }, args)
  }
}

const RUNTIME = 'synthetic-original-runtime'
const SOURCE = 'synthetic-original-installation'
const HOME = 'synthetic-original-home'
const ids = ['original-1', 'original-2', 'original-3', 'original-4', 'original-5']

it('admits two attached windows without a second owner and retires an old window without stopping Home', async () => {
  const ownerPreflight = vi.fn(() => true)
  const windows: TestContents[] = []
  native.create.mockImplementation(() => {
    const webContents = new TestContents()
    windows.push(webContents)
    return { webContents }
  })
  native.load.mockImplementation(() => {
    // The real shell must register its IPC before the renderer can run.
    expect(native.handlers.has('runtime:call')).toBe(true)
  })

  const bots = ids.map((id) =>
    BotSchema.parse({
      id,
      name: id,
      hostId: 'local',
      folder: id,
      folderWorkspaceId: id,
      agent: 'codex',
      avatar: null,
      paused: false,
      createdAt: 10,
      updatedAt: 11,
      notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
      members: [{ id: 'private-connector-member', name: 'Private connector member' }],
      slack: null,
      chatSessionId: id === ids[0] ? HOME : null
    })
  )
  const listeners = new Set<(event: RuntimeClientEvent) => void>()
  let botsEnabled = true
  let homeMembership = true
  const homeKey = folderWorkspaceKey(ids[0])
  const homeTab = {
    id: 'original-home-tab',
    entityId: HOME,
    groupId: 'original-home-group',
    contentType: 'agent-session',
    worktreeId: homeKey,
    executionHostId: 'local',
    label: 'synthetic-private-home-title',
    agentSessionAgent: 'codex',
    sortOrder: 0,
    createdAt: 101
  }
  const listing = vi.fn(() => ({
    bots,
    botsEnabled,
    hideBotCreatedWorkspaces: true,
    defaultBotsPending: false
  }))
  const runtime = {
    getRuntimeId: () => RUNTIME,
    bots: { list: () => bots, listing, enabled: () => botsEnabled },
    onClientEvent: (listener: (event: RuntimeClientEvent) => void) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    getClientSettings: () => ({}),
    getUIState: () => ({ lastActiveRepoId: 'synthetic-private-owner-repo' }),
    requireStore: () => ({
      getSettings: () => ({ workspaceDir: '/synthetic-private-owner-home' }),
      getOnboarding: () => ({
        ...getDefaultOnboardingState(),
        closedAt: 42,
        outcome: 'dismissed',
        lastCompletedStep: 4,
        checklist: { addedRepo: true }
      }),
      getFolderWorkspace: (id: string) =>
        id === ids[0] && homeMembership
          ? {
              id,
              projectGroupId: 'synthetic-bot-workspaces',
              folderPath: `/synthetic-bots/${id}`,
              externalConversations: ['synthetic-private-conversation'],
              comment: 'synthetic-private-workspace-note'
            }
          : undefined,
      getProjectGroup: () => ({
        id: 'synthetic-bot-workspaces',
        name: 'Synthetic Bots',
        parentPath: '/synthetic-bots',
        parentGroupId: 'synthetic-private-parent'
      }),
      getWorkspaceSession: () => ({
        ...getDefaultWorkspaceSession(),
        activeWorktreeId: 'synthetic-private-terminal-workspace',
        openFilesByWorktree: {
          [homeKey]: [{ dirtyDraftContent: 'synthetic-private-dirty-draft' }]
        },
        unifiedTabs: {
          [homeKey]: [
            homeTab,
            { ...homeTab, id: 'synthetic-private-terminal', contentType: 'terminal' }
          ],
          'synthetic-private-terminal-workspace': [homeTab]
        }
      })
    }),
    readPairedDeviceName: () => null
  }
  const host = hostStub()
  const message = (itemId: string, sequence: number, text: string): AgentJournalRenderItem => ({
    itemId,
    sequence,
    revision: 1,
    observedAt: sequence,
    body: { kind: 'message', role: 'assistant', blocks: [{ type: 'text', text }] }
  })
  const journal = [message('original-item', 1, 'Saved Home history')]
  let started = 0
  const gate = Promise.withResolvers<void>()
  const pendingRead = Promise.withResolvers<void>()
  const readStarted = Promise.withResolvers<void>()
  let holdRead = false
  hostCalls.history.mockImplementation(async (): Promise<AgentSessionHistoryResult> => {
    if (holdRead) {
      holdRead = false
      readStarted.resolve()
      await pendingRead.promise
    }
    const cursor = { epoch: 'synthetic-home-epoch', sequence: journal.length }
    return {
      ok: true,
      providerSession: { key: 'session_id', id: 'synthetic-private-provider-session' },
      page: {
        sessionId: HOME,
        epoch: cursor.epoch,
        direction: 'tail',
        items: journal.slice(),
        queuedMessages: [
          {
            messageId: 'synthetic-private-queued-message',
            position: 0,
            state: 'waiting',
            body: {
              kind: 'message',
              role: 'user',
              blocks: [{ type: 'text', text: 'Queued draft' }]
            }
          }
        ],
        submissions: [],
        removedItemIds: [],
        hasOlder: false,
        hasNewer: false,
        window: { oldest: { ...cursor, sequence: 1 }, newest: cursor, nextCursor: cursor }
      }
    }
  })
  const heldHomeTask = () => {
    started++
    return gate.promise.then(() => {
      journal.push(message('completed-item', 2, 'Held Home task completed once'))
    })
  }
  const grant = (accountId: string): DesktopOwnerWindowAuthorization => ({
    accountId,
    sourceId: SOURCE,
    runtimeId: RUNTIME
  })
  // The fixture supplies only in-process evidence. There is no discovery or transport override.
  let activeA = grant('synthetic-A')
  let activeB: DesktopOwnerWindowAuthorization | null = grant('synthetic-B')
  const open = async (connection: AttachedDesktopOwner | null) => {
    let attached: Promise<void> | undefined
    expect(
      beginDesktopProcessLaunch(
        { kind: 'attached', connection },
        {
          preflightOwner: ownerPreflight,
          startAttached: (admitted) => {
            attached = startAttachedMainWindow(admitted)
          }
        }
      )
    ).toBe(false)
    await attached
    return windows.at(-1)!
  }
  const list = (window: TestContents) => window.invoke('runtime:call', { method: 'bots.list' })
  const history = (window: TestContents, sessionId = HOME) =>
    window.invoke('runtime:call', {
      method: 'agentSession.history',
      params: { sessionId, direction: 'tail' }
    })
  const subscribe = (window: TestContents) =>
    window.invoke('runtime:subscribe', {
      method: 'runtime.clientEvents.subscribe',
      subscriptionId: 'same-id-in-each-window'
    })
  const publish = (event: RuntimeClientEvent) => {
    for (const listen of listeners) {
      listen(event)
    }
  }
  publishHostDescriptor(RUNTIME, { installationId: SOURCE })
  setStructuredAgentSessionHost(host)
  try {
    // SAFETY: the real read-only dispatcher and window adapter need only the fixture's owner ports.
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: The fake implements the runtime ports used by the fixture.
    const owner = runtime as unknown as KnotportRuntimeService
    const first = new DesktopOwnerWindowConnection(
      owner,
      { currentAuthorization: () => activeA },
      activeA
    )
    const second = new DesktopOwnerWindowConnection(
      owner,
      { currentAuthorization: () => activeB },
      activeB!
    )
    await expect(open(null)).rejects.toThrow(
      'An authenticated original desktop connection is required'
    )
    const expired = grant('synthetic-expired')
    expect(
      () => new DesktopOwnerWindowConnection(owner, { currentAuthorization: () => null }, expired)
    ).toThrow('window authorization is unavailable')
    const wrongRuntime = { ...grant('synthetic-wrong-runtime'), runtimeId: 'old-incarnation' }
    expect(
      () =>
        new DesktopOwnerWindowConnection(
          owner,
          { currentAuthorization: () => wrongRuntime },
          wrongRuntime
        )
    ).toThrow('window authorization is unavailable')
    let pendingGrant: DesktopOwnerWindowAuthorization | null = grant('synthetic-pending')
    const pending = new DesktopOwnerWindowConnection(
      owner,
      { currentAuthorization: () => pendingGrant },
      pendingGrant
    )
    const ready = Promise.withResolvers<void>()
    native.whenReady.mockImplementationOnce(() => ready.promise)
    const refused = open(pending)
    pendingGrant = null
    ready.resolve()
    await expect(refused).rejects.toThrow('window authorization is unavailable')
    expect(native.create).not.toHaveBeenCalled()
    expect(native.handlers.size).toBe(0)
    expect(listing).not.toHaveBeenCalled()
    expect(hostCalls.history).not.toHaveBeenCalled()
    expect(listeners.size).toBe(0)

    const held = heldHomeTask()
    const a = await open(first)
    const b = await open(second)
    for (const window of [a, b]) {
      // The desktop startup hook issues these native preference reads before catalog hydration.
      const [settings, ui, onboarding] = await Promise.all([
        window.invoke('settings:get', undefined),
        window.invoke('ui:get', undefined),
        window.invoke('onboarding:get', undefined)
      ])
      expect(settings).toMatchObject({ botsEnabled: true })
      expect(JSON.stringify(settings)).not.toContain('synthetic-private-owner-home')
      expect(ui).toMatchObject({ lastActiveRepoId: null })
      expect(JSON.stringify(ui)).not.toContain('synthetic-private-owner-repo')
      expect(onboarding).toMatchObject({
        closedAt: 0,
        outcome: 'dismissed',
        lastCompletedStep: -1,
        checklist: { addedRepo: false }
      })
    }
    botsEnabled = false
    await expect(b.invoke('settings:get', undefined)).resolves.toMatchObject({ botsEnabled: false })
    await expect(b.invoke('folderWorkspaces:list', undefined)).resolves.toEqual([])
    await expect(b.invoke('session:get', undefined)).resolves.toMatchObject({ unifiedTabs: {} })
    await expect(history(b)).rejects.toThrow('conversation is unavailable')
    botsEnabled = true
    for (const window of [a, b]) {
      await expect(window.invoke('repos:list', undefined)).resolves.toEqual([])
      await expect(window.invoke('folderWorkspaces:list', undefined)).resolves.toMatchObject([
        { id: ids[0], projectGroupId: 'synthetic-bot-workspaces', linkedTask: null, comment: '' }
      ])
      const session = await window.invoke('session:get', undefined)
      expect(session).toMatchObject({
        terminalLayoutsByTabId: {},
        openFilesByWorktree: {},
        activeWorktreeId: null,
        unifiedTabs: { [homeKey]: [{ id: 'original-home-tab', entityId: HOME, label: 'Home' }] }
      })
      expect(JSON.stringify(session)).not.toContain('synthetic-private')
      await expect(window.invoke('runtime:getStatus', undefined)).resolves.toMatchObject({
        runtimeId: RUNTIME,
        authoritativeWindowId: null,
        capabilities: []
      })
      await expect(
        window.invoke('app:prepareTerminalStartupRestoration', undefined)
      ).rejects.toThrow('No handler')
    }
    homeMembership = false
    await expect(a.invoke('session:get', undefined)).resolves.toMatchObject({ unifiedTabs: {} })
    await expect(history(a)).rejects.toThrow('conversation is unavailable')
    homeMembership = true
    await expect(a.invoke('ui:get', undefined, {})).rejects.toThrow('unauthorized window')
    await expect(a.invoke('ui:set', { lastActiveRepoId: 'synthetic-repo' })).rejects.toThrow(
      'No handler'
    )
    for (const window of [a, b]) {
      const result = await list(window)
      expect(result).toMatchObject({ ok: true, result: { bots: ids.map((id) => ({ id })) } })
      expect(JSON.stringify(result)).not.toContain('private-connector-member')
      const saved = await history(window)
      expect(JSON.stringify(saved)).not.toContain('synthetic-private-')
      expect(saved, JSON.stringify(saved)).toMatchObject({
        ok: true,
        result: {
          page: {
            sessionId: HOME,
            items: [{ itemId: 'original-item', body: { blocks: [{ text: 'Saved Home history' }] } }]
          }
        }
      })
      expect(await subscribe(window)).toEqual({ subscribed: true })
      window.deliveries.length = 0
    }
    await expect(history(a, 'synthetic-account-b-social-thread')).rejects.toThrow(
      'conversation is unavailable'
    )
    await expect(a.invoke('runtime:call', { method: 'bots.list' }, {})).rejects.toThrow(
      'unauthorized window'
    )
    const delayed = [...listeners]
    publish({ type: 'activityMarksChanged', accountId: 'synthetic-A' })
    expect(a.deliveries).toMatchObject([{ payload: { result: { type: 'activityMarksChanged' } } }])
    expect(b.deliveries).toEqual([])
    a.deliveries.length = 0
    publish({ type: 'botsChanged', kinds: ['groups'], groupIds: ['private-group'] })
    expect(a.deliveries).toEqual([])
    expect(b.deliveries).toEqual([])
    publish({
      type: 'botsChanged',
      kinds: ['bot', 'groups'],
      groupIds: ['private-group']
    })
    for (const window of [a, b]) {
      expect(window.deliveries[0]).toEqual({ channel: 'bots:changed', payload: { kinds: ['bot'] } })
      expect(JSON.stringify(window.deliveries)).not.toContain('private-group')
      window.deliveries.length = 0
    }

    holdRead = true
    const oldHistory = history(a)
    await readStarted.promise
    expect(
      shouldQuitWhenAllWindowsClosed({
        platform: 'darwin',
        isQuitting: false,
        isServeMode: false,
        hasOpenedMainWindow: true
      })
    ).toBe(false)
    a.close()
    expect(listeners.size).toBe(1)
    pendingRead.resolve()
    await expect(oldHistory).rejects.toThrow('desktop window changed')
    activeA = grant('synthetic-A')
    for (const listener of delayed) {
      listener({ type: 'activityMarksChanged', accountId: 'synthetic-A' })
    }
    expect(a.deliveries).toEqual([])
    expect(b.deliveries).toEqual([])
    await expect(open(first)).rejects.toThrow('window authorization is unavailable')
    expect(windows).toHaveLength(2)

    const freshA = new DesktopOwnerWindowConnection(
      owner,
      { currentAuthorization: () => activeA },
      activeA
    )
    const aAgain = await open(freshA)
    expect(await list(aAgain)).toMatchObject({ result: { bots: ids.map((id) => ({ id })) } })
    expect(await subscribe(aAgain)).toEqual({ subscribed: true })
    aAgain.deliveries.length = 0
    publish({ type: 'activityMarksChanged', accountId: 'synthetic-B' })
    expect(aAgain.deliveries).toEqual([])
    expect(b.deliveries).toMatchObject([{ payload: { result: { type: 'activityMarksChanged' } } }])
    expect(await history(aAgain)).toMatchObject({
      result: { page: { items: [{ itemId: 'original-item' }] } }
    })
    expect(started).toBe(1)
    const revokedSession = b.invoke('session:get', undefined)
    const lateSettings = b.invoke('settings:get', undefined)
    activeB = null
    await expect(revokedSession).rejects.toThrow('window authorization is unavailable')
    await expect(lateSettings).rejects.toThrow('window authorization is unavailable')
    b.deliveries.length = 0
    publish({ type: 'activityMarksChanged', accountId: 'synthetic-B' })
    expect(b.deliveries).toEqual([])
    await expect(list(b)).rejects.toThrow('window authorization is unavailable')
    await expect(b.invoke('settings:get', undefined)).rejects.toThrow(
      'window authorization is unavailable'
    )
    expect(await history(aAgain)).toMatchObject({
      result: { page: { items: [{ itemId: 'original-item' }] } }
    })
    gate.resolve()
    await held
    await expect(history(aAgain)).resolves.toMatchObject({
      result: { page: { items: [{ itemId: 'original-item' }, { itemId: 'completed-item' }] } }
    })
    const switchedSession = aAgain.invoke('session:get', undefined)
    activeA = grant('synthetic-B')
    await expect(switchedSession).rejects.toThrow('window authorization is unavailable')
    expect(started).toBe(1)
    expect(ownerPreflight).not.toHaveBeenCalled()
    expect(hostCalls.close).not.toHaveBeenCalled()
  } finally {
    vi.unstubAllGlobals()
    gate.resolve()
    pendingRead.resolve()
    windows.filter((window) => !window.isDestroyed()).forEach((window) => window.close())
    setStructuredAgentSessionHost(null)
    publishHostDescriptor(RUNTIME, null)
  }
})
