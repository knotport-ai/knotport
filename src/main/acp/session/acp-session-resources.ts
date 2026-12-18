import * as sharedPool from '../shared-server/acp-shared-server-pool-resolve'
import type { AgentSessionExecutionLocation } from '../../../shared/agent-session/lifecycle/agent-session-record'
import type { StructuredAgentSessionAdapter as SessionAdapter } from '../../native-chat/agent-session-wire/providers/structured-agent-session-adapter'
import type { AcpStructuredSession } from './acp-structured-session-contract'
import * as adapterDeps from './acp-structured-session-adapter-deps'
import { acpChildStopCapabilities, stopAcpChildren } from '../turns/acp-structured-child-stop'
import * as childState from './children/acp-structured-child'
import { AcpStructuredChildren } from './children/acp-structured-child-lifecycle'
import { AcpConversationCopies } from '../conversation-copy/acp-conversation-copies'
import { AcpTextTasks } from '../text-task/acp-text-task'
import { supportsAcpStructuredLocation } from './acp-structured-location-support'

export abstract class AcpSessionResources {
  readonly atRestCommands: adapterDeps.AcpStructuredSessionAdapterDeps['atRestCommands']
  readonly reconcileAtRestHistory?: SessionAdapter['reconcileAtRestHistory']
  protected readonly children: AcpStructuredChildren
  private readonly copies: AcpConversationCopies
  private readonly textTasks: AcpTextTasks
  protected readonly sharedServers: ReturnType<typeof sharedPool.resolveAcpSharedServerPool>
  /** Mail still preparing holds the steering slot, so the host keeps the next one unprepared. */
  protected readonly preparingMail = new WeakMap<AcpStructuredSession, number>()
  constructor(protected readonly deps: adapterDeps.AcpStructuredSessionAdapterDeps) {
    this.atRestCommands = deps.atRestCommands
    if (deps.spec.reconcileAtRestHistory) {
      this.reconcileAtRestHistory = deps.spec.reconcileAtRestHistory
    }
    this.children = new AcpStructuredChildren(deps)
    this.copies = new AcpConversationCopies(deps)
    this.textTasks = new AcpTextTasks(deps)
    this.sharedServers = sharedPool.resolveAcpSharedServerPool(deps)
  }

  generateText: NonNullable<SessionAdapter['generateText']> = (input) =>
    this.textTasks.generate(input)

  copyConversation: NonNullable<SessionAdapter['copyConversation']> = (input) =>
    this.copies.copy(input)

  supportsLocation = (location: AgentSessionExecutionLocation): boolean => {
    const { spec, isWindowsProcessStartTimeAvailable } = this.deps
    return supportsAcpStructuredLocation(spec, location, isWindowsProcessStartTimeAvailable)
  }

  protected readonly graceMs = (): number => this.deps.stopGraceMs ?? adapterDeps.ACP_STOP_GRACE_MS

  protected readonly live = (sessionId: string): AcpStructuredSession => {
    const session = this.children.sessions.get(sessionId)
    if (!session || !childState.isAcpReadySession(session) || session.journalClosed !== null) {
      throw new Error(`no live ${this.deps.spec.agent} child owns ${sessionId}`)
    }
    return session
  }

  // Until startup opens the session, the host retains responsibility for held sends.
  heldSends = (sessionId: string): ReadonlySet<string> | undefined =>
    this.children.sessions.get(sessionId)?.turns?.heldSends

  stopBackgroundTasks: NonNullable<SessionAdapter['stopBackgroundTasks']> = (input) =>
    stopAcpChildren(this.live(input.sessionId), input.fence, input.taskIds, input.acknowledge)

  backgroundTaskStops = (sessionId: string) =>
    acpChildStopCapabilities(this.children.sessions.get(sessionId))

  // A released or closed session's start has no reader left for its ending.
  closeSession = (sessionId: string): Promise<boolean> => {
    this.children.endings.retire(sessionId)
    return this.children.close(sessionId)
  }
  disposeSession = this.closeSession
  releaseAcquisition = (input: { sessionId: string }) => this.closeSession(input.sessionId)
  hasOwnedAcquisition = (sessionId: string): boolean =>
    this.children.sessions.has(sessionId) ||
    this.children.starts.failedSessionIds().includes(sessionId)
  forceCloseSession = (sessionId: string): Promise<boolean> => this.children.close(sessionId, false)

  closeAll = (): Promise<void> =>
    sharedPool.closeAdapterWithSharedServers(
      this.children,
      [this.atRestCommands?.closeAll?.(), this.copies.closeAll(), this.textTasks.closeAll()],
      this.sharedServers
    )

  drainPendingWrites = () => this.children.drainPendingWrites()

  protected readonly now = (): number => (this.deps.now ?? Date.now)()
}
