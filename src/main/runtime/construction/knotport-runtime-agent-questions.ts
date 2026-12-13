// The runtime layer that decides when an agent question's asker is told its taker stopped without
// answering: it reads each party's chat, terminal and deliveries for the question reconciler.
import { KnotportRuntimeWithAgentTransitions } from './knotport-runtime-agent-transitions'
import { KnotportRuntimeWithSidebarTemporal } from '../sidebar-inputs/knotport-runtime-sidebar-temporal'
import { KNOTPORT_SIDEBAR_INPUTS_IS_MAIN } from '../../../shared/sidebar-list/feed/sidebar-inputs-switch'
import type { OrchestrationDb } from '../orchestration/db/orchestration-db'
import {
  installQuestionReconciler,
  type QuestionReconcilerInstall
} from '../orchestration/mailbox/questions/question-reconciler-install'
import type { QuestionReconciler } from '../orchestration/mailbox/questions/question-reconciler'
import {
  liveLineageSession,
  type QuestionPartyReads
} from '../orchestration/mailbox/questions/question-party-facts'
import { mailTakerKey, sessionMailTaker } from '../orchestration/db/messages/mail-taker'
import { isMailboxTerminalTakingInput } from '../orchestration/mailbox/routing/mailbox-owner'

const KnotportRuntimeSidebarBase: typeof KnotportRuntimeWithAgentTransitions =
  KNOTPORT_SIDEBAR_INPUTS_IS_MAIN
    ? KnotportRuntimeWithSidebarTemporal
    : KnotportRuntimeWithAgentTransitions

export abstract class KnotportRuntimeWithAgentQuestions extends KnotportRuntimeSidebarBase {
  /** Decides when an agent question's asker is told its taker stopped without answering. */
  questionReconciler: QuestionReconciler | null = null
  private stopQuestionReconciler: (() => void) | undefined

  protected startQuestionReconciler(
    db: OrchestrationDb,
    notices: QuestionReconcilerInstall['notices']
  ): void {
    this.stopQuestionReconciler?.()
    const installed = installQuestionReconciler(db, {
      reads: this.questionPartyReads(),
      notices,
      sessionParty: (sessionId) => mailTakerKey(sessionMailTaker(sessionId)),
      terminalOfPty: (ptyId) => this.getOrchestrationMailboxTerminal(ptyId)?.handle ?? null,
      terminalOfPane: (paneKey) => this.getTerminalHandleForPaneKey(paneKey),
      subscribePanes: (listener) => this.agentTransitions.subscribe(listener)
    })
    this.questionReconciler = installed.reconciler
    this.stopQuestionReconciler = installed.stop
  }

  private questionPartyReads(): Omit<QuestionPartyReads, 'chatRunning'> {
    const structured = this.orchestrationStructuredMailboxPointerDelivery
    return {
      liveSession: liveLineageSession,
      chatReceiving: (mailbox) => structured.receiving(mailbox),
      chatHandingOver: (mailbox) => structured.handingOver(mailbox),
      terminal: (handle) => {
        const terminal = this.getOrchestrationMailboxTerminalForHandle(handle)
        return terminal
          ? {
              ptyId: terminal.ptyId,
              paneKeys: terminal.paneKeys,
              asking: this.isPtyAwaitingUserInput(terminal.ptyId),
              takesInput: isMailboxTerminalTakingInput(terminal),
              working: terminal.paneKeys.some(
                (paneKey) => this.agentTransitions.phaseOf(paneKey) === 'working'
              )
            }
          : null
      },
      terminalHandingOver: (ptyId) => this.orchestrationMailboxPointerDelivery.handingOver(ptyId)
    }
  }
}
