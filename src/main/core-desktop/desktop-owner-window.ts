import type { z } from 'zod'
import {
  eligibleAppleBot,
  AppleWindowRelay,
  type AppleWindowEvent
} from '../apple-events/apple-route'
import { randomUUID } from 'node:crypto'
import type { AgentSessionHistoryResult } from '../../shared/agent-session/agent-session-wire'
import type { OnboardingState } from '../../shared/onboarding/onboarding-state-types'
import type {
  ExpectedRuntimeSource,
  RuntimeRpcResponse
} from '../../shared/remote-runtime/rpc/runtime-rpc-envelope'
import type { RuntimeClientEvent } from '../../shared/remote-runtime/session-graph/runtime-client-events'
import type { RuntimeStatus } from '../../shared/remote-runtime/session-graph/runtime-session-contracts'
import { HistoryParams } from '../../shared/rpc-contract/structured-agent-session/structured-agent-session-params'
import { DESKTOP_RENDERER_RUNTIME_CLIENT_CAPABILITIES } from '../ipc/runtime-client/desktop-renderer-runtime-capabilities'
import { DESKTOP_RPC_CALLER } from '../runtime/rpc/callers/rpc-caller-identity'
import { RpcDispatcher } from '../runtime/rpc/dispatcher'
import { getRuntimeSourceStamp } from '../runtime/hosts/platform-probe/host-descriptor'
import type { KnotportRuntimeService } from '../runtime/knotport-runtime'
import type { AttachedPeopleEvent, AttachedPeopleWindow } from './attached-people'
import {
  attachedBotCard,
  attachedBotWorkspaces,
  attachedHomeSession,
  attachedWorkspaceCatalog
} from './attached-bot-workspaces'

/** A main-process grant retained by the authenticated connection, never supplied by a renderer. */
export type DesktopOwnerWindowAuthorization = Readonly<
  ExpectedRuntimeSource & { accountId: string }
>

/** Only a continuous verified session may renew a grant ID. Revocation and expiry retire it. */
export type DesktopOwnerWindowLease = Readonly<
  DesktopOwnerWindowAuthorization & { grantId: string; expiresAt: number }
>

export type AuthenticatedDesktopOwnerPeer = {
  currentAuthorization(): DesktopOwnerWindowAuthorization | null
}

/** The trusted process handoff supplies this port only after authenticating the owner. */
export type AttachedDesktopOwner = Pick<
  DesktopOwnerWindowConnection,
  | 'requireCurrent'
  | 'readStartupPreferences'
  | 'readWorkspaceCatalog'
  | 'readHomeSession'
  | 'readRuntimeStatus'
  | 'call'
  | 'response'
  | 'subscribe'
> & { close?(): void; detachSignIn?(): Promise<void>; openAnotherAccountWindow?(): Promise<void> }

type DesktopOwnerStartupPreferences = {
  botsEnabled: boolean
  onboarding: { closed: boolean; outcome: OnboardingState['outcome'] }
}

type DesktopOwnerWindowEvent =
  | { type: 'activityMarksChanged' }
  | { type: 'botsChanged'; kinds: ['bot'] }
  | z.infer<typeof AppleWindowEvent>
  | AttachedPeopleEvent

const unavailable = () => new Error('The original desktop window authorization is unavailable.')

export function bindDesktopOwnerWindowLease(
  runtime: KnotportRuntimeService,
  requirePeer: () => void,
  currentLease: () => DesktopOwnerWindowLease | null,
  initial: DesktopOwnerWindowLease | null
): DesktopOwnerWindowConnection {
  if (!initial?.grantId || !initial.accountId) {
    throw unavailable()
  }
  const { grantId, accountId, sourceId, runtimeId } = initial
  const authorization: DesktopOwnerWindowAuthorization = { accountId, sourceId, runtimeId }
  return new DesktopOwnerWindowConnection(
    runtime,
    {
      currentAuthorization: () => {
        try {
          requirePeer()
          const lease = currentLease()
          return lease?.grantId === grantId &&
            lease.accountId === accountId &&
            lease.sourceId === sourceId &&
            lease.runtimeId === runtimeId &&
            Number.isFinite(lease.expiresAt) &&
            lease.expiresAt > Date.now()
            ? authorization
            : null
        } catch {
          return null
        }
      }
    },
    authorization
  )
}

function windowEvent(event: RuntimeClientEvent, accountId: string): DesktopOwnerWindowEvent | null {
  if (event.type === 'activityMarksChanged' && event.accountId === accountId) {
    return { type: 'activityMarksChanged' }
  }
  // A general Bot change can also include private conversation or Item IDs.
  if (event.type === 'botsChanged' && event.kinds?.includes('bot')) {
    return { type: 'botsChanged', kinds: ['bot'] }
  }
  return null
}

/** Binds read-only window operations on the original runtime after transport admission. */
export class DesktopOwnerWindowConnection {
  private readonly scope: DesktopOwnerWindowAuthorization
  private dispatcher: Promise<RpcDispatcher> | undefined
  private readonly apple = new AppleWindowRelay()
  private emitApple?: (event: z.infer<typeof AppleWindowEvent>) => void
  private revoked = false
  private people?: AttachedPeopleWindow

  constructor(
    private readonly runtime: KnotportRuntimeService,
    private readonly peer: AuthenticatedDesktopOwnerPeer,
    private readonly authorization: DesktopOwnerWindowAuthorization
  ) {
    this.scope = { ...authorization }
    this.requireCurrent()
  }

  bindPeople(people: AttachedPeopleWindow): void {
    if (!this.isCurrent() || this.people) {
      people.close()
      throw unavailable()
    }
    this.people = people
  }

  close(): void {
    this.revoked = true
    this.apple.close()
    this.people?.close()
  }

  private historyDispatcher(): Promise<RpcDispatcher> {
    this.dispatcher ??=
      import('../runtime/rpc/methods/structured-sessions/structured-agent-session').then(
        ({ STRUCTURED_AGENT_SESSION_METHODS }) =>
          new RpcDispatcher({
            runtime: this.runtime,
            methods: STRUCTURED_AGENT_SESSION_METHODS.filter(
              (route) => route.name === 'agentSession.history'
            )
          })
      )
    return this.dispatcher
  }

  isCurrent(): boolean {
    if (this.revoked) {
      return false
    }
    const grant = this.authorization
    const scope = this.scope
    const source = getRuntimeSourceStamp(this.runtime)
    const current =
      this.peer.currentAuthorization() === grant &&
      Boolean(scope.accountId) &&
      grant.accountId === scope.accountId &&
      grant.sourceId === scope.sourceId &&
      grant.runtimeId === scope.runtimeId &&
      source?.sourceId === scope.sourceId &&
      source.incarnation === scope.runtimeId
    if (!current) {
      this.close()
    }
    return current
  }

  requireCurrent(): void {
    if (!this.isCurrent()) {
      throw unavailable()
    }
  }

  async readStartupPreferences(): Promise<DesktopOwnerStartupPreferences> {
    this.requireCurrent()
    const onboarding = this.runtime.requireStore().getOnboarding?.()
    if (!onboarding) {
      throw unavailable()
    }
    return {
      botsEnabled: this.runtime.bots.enabled(),
      onboarding: { closed: onboarding.closedAt !== null, outcome: onboarding.outcome }
    }
  }

  private readBotWorkspaces() {
    this.requireCurrent()
    const store = this.runtime.requireStore()
    const bots = this.runtime.bots.enabled() ? this.runtime.bots.list() : []
    return { store, workspaces: attachedBotWorkspaces(store, bots) }
  }

  async readWorkspaceCatalog(): Promise<ReturnType<typeof attachedWorkspaceCatalog>> {
    return attachedWorkspaceCatalog(this.readBotWorkspaces().workspaces)
  }

  async readHomeSession(): Promise<ReturnType<typeof attachedHomeSession>> {
    const { store, workspaces } = this.readBotWorkspaces()
    return attachedHomeSession(store, workspaces)
  }

  async readRuntimeStatus(): Promise<RuntimeStatus> {
    this.requireCurrent()
    return {
      runtimeId: this.scope.runtimeId,
      rendererGraphEpoch: 0,
      graphStatus: 'unavailable',
      authoritativeWindowId: null,
      liveTabCount: 0,
      liveLeafCount: 0,
      capabilities: []
    }
  }

  private canReadHome(sessionId: string): boolean {
    return this.readBotWorkspaces().workspaces.some(({ bot }) => bot.chatSessionId === sessionId)
  }

  response(id: string, result: unknown): RuntimeRpcResponse<unknown> {
    this.requireCurrent()
    return { id, ok: true, result, _meta: { runtimeId: this.scope.runtimeId } }
  }

  async call(method: string, params: unknown): Promise<RuntimeRpcResponse<unknown>> {
    this.requireCurrent()
    if (method === 'apple.attach' && this.emitApple && process.platform === 'darwin') {
      this.apple.attach(this.runtime, this.emitApple, () => this.requireCurrent())
      return this.response('desktop-ipc', true)
    }
    if (method === 'apple.eligible') {
      return this.response('desktop-ipc', eligibleAppleBot(this.runtime, params))
    }
    if (method === 'apple.answer') {
      return this.response('desktop-ipc', await this.apple.answer(params))
    }
    if (method === 'bots.list') {
      const listing = this.runtime.bots.listing()
      return this.response('desktop-ipc', { ...listing, bots: listing.bots.map(attachedBotCard) })
    }
    if (method === 'people.invoke' && this.people) {
      return this.response('desktop-ipc', await this.people.invoke(params))
    }
    if (method !== 'agentSession.history') {
      throw new Error('This operation is unavailable in the attached desktop window.')
    }
    const history = HistoryParams.parse(params)
    if (!this.canReadHome(history.sessionId)) {
      throw new Error('This conversation is unavailable in the attached desktop window.')
    }
    const dispatcher = await this.historyDispatcher()
    this.requireCurrent()
    const response = await dispatcher.dispatch(
      {
        id: randomUUID(),
        authToken: 'desktop-ipc',
        method,
        params: history,
        expectedRuntimeSource: {
          sourceId: this.scope.sourceId,
          runtimeId: this.scope.runtimeId
        }
      },
      {
        clientId: 'desktop-owner-window',
        caller: DESKTOP_RPC_CALLER,
        clientKind: 'runtime',
        clientCapabilities: DESKTOP_RENDERER_RUNTIME_CLIENT_CAPABILITIES,
        beforeInvoke: () => this.requireCurrent()
      }
    )
    this.requireCurrent()
    if (!this.canReadHome(history.sessionId)) {
      throw new Error('This conversation is unavailable in the attached desktop window.')
    }
    if (!response.ok) {
      return response
    }
    // This dispatcher contains only the typed agentSession.history route.
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: The dispatcher result comes from the scoped method selected immediately above.
    const { providerSession: _, page, ...result } = response.result as AgentSessionHistoryResult
    const {
      queuedMessages: _queued,
      queuePause: _pause,
      nextQueuedMessageId: _next,
      ...transcript
    } = page
    return { ...response, result: { ...result, page: transcript } }
  }

  subscribe(emit: (event: DesktopOwnerWindowEvent) => void): () => void {
    this.requireCurrent()
    this.emitApple = emit
    const stopPeople = this.people?.subscribe((event) => {
      if (this.isCurrent()) {
        emit(event)
      }
    })
    const stopRuntime = this.runtime.onClientEvent(
      (event) => {
        if (!this.isCurrent()) {
          return
        }
        const scoped = windowEvent(event, this.scope.accountId)
        if (scoped) {
          emit(scoped)
        }
      },
      { consumesTerminalSideEffects: false }
    )
    return () => {
      this.apple.close()
      this.emitApple = undefined
      stopPeople?.()
      stopRuntime()
    }
  }
}
