import { useNativeChatSignInIntent } from './messages/notices/use-native-chat-sign-in-intent'
import { NativeSelectionDock, botMessageSource } from '../forward-message/NativeMessageSelection'
import { NativeChatStructuredSurface } from './composer/resend/NativeChatStructuredSurface'
import { ListeningStrip } from '../listening/ListeningStrip'
import { ListeningChatContext, useListeningChat } from '../listening/ListeningChat'
import { useStructuredSessionDelivery } from './use-structured-session-delivery'
import { isDefaultSuperagent } from '../../../../shared/bots/default-bots'
import { useChatStarterActions } from './use-chat-starter-actions'
import {
  useNativeChatStructuredSessionController,
  structuredTranscriptState
} from './use-native-chat-structured-session-controller'
import { useBotLinkPrompt } from '@/lib/agent-session/open/bot-link-item-target'
import { NativeChatPairedServerAskStack } from './paired-server-asks/NativeChatPairedServerAskStack'
import { NativeChatUsageLimitActionsProvider } from './usage/NativeChatUsageLimitActions'
import { NativeChatStructuredDockFooter } from './pane/dock/NativeChatStructuredDockFooter'
import { NativeChatKnotportStopContext } from './messages/notices/native-chat-knotport-stop-context'
import { useNativeChatHandOff } from './pane/actions/use-native-chat-hand-off'
import { useNativeChatStructuredPaneNotices } from '@/components/native-chat/messages/notices/use-native-chat-structured-pane-notices'
import { useNativeChatSessionSwapState } from './pane/ownership/use-native-chat-session-swap-state'
import { NativeChatStructuredPromptCard } from './prompts/NativeChatStructuredPromptCard'
import { NativeChatHistoryPlaceholder } from './host-access/NativeChatHistoryPlaceholder'
import { NativeChatSubagentTranscripts } from './subagents/NativeChatSubagentTranscripts'
import { NativeChatSubagentSheetLayer } from './subagents/NativeChatSubagentSheetLayer'
import { ComposerFloatSlotProvider } from './composer/editor/composer-float-slot'
import { useStructuredNativeChatSubagents } from './subagents/use-structured-native-chat-subagents'
import { NativeChatContextClearFade } from './conversation/projection/NativeChatContextClearFade'
import { useStructuredNativeChatSubmitReveal as useSubmitReveal } from './pane/actions/use-structured-native-chat-submit-reveal'
import { useStructuredPromptResponseHold } from './prompts/use-structured-prompt-response-hold'
import { nativeChatStructuredAsyncQuestion as asyncCard } from './prompts/NativeChatStructuredAsyncQuestion'
import {
  selectNativeChatViewState,
  structuredChatHistoryPhase
} from './session/status/native-chat-view-state'
import { useNativeChatFileLinkContext } from './links/actions/use-native-chat-file-link-context'
import { useRecheckNativeChatFileLinksWhenTurnEnds } from './links/actions/use-native-chat-file-link-existence'
import { useBotChatOwner } from '../bots/use-bot-chat-identity'
import {
  NativeChatSlackMirrorContext,
  useNativeChatSlackMirror
} from './slack-mirror/native-chat-slack-mirror'
import { useNativeChatImageRuntimeContext } from './media/images/native-chat-image-runtime-context'
import { useStructuredNativeChatPaneCommands } from './pane/actions/use-structured-native-chat-pane-commands'
import { useNativeChatSurface } from './use-native-chat-surface'
import { NativeChatHostFindContext } from './viewport/find/native-chat-host-find'
import { useStructuredNativeChatHostFind } from './viewport/find/use-structured-native-chat-host-find'
import { NativeChatSurfaceFindBar } from './NativeChatSurface'
import type { NativeChatStructuredViewProps } from './native-chat-view-types'
import { useNativeChatInterruptedContinuation } from './usage/NativeChatInterruptedContinue'
import { NativeChatPromptSlotNotices } from './composer/controls/NativeChatComposerNotices'
import { NativeChatAntigravityAuthProvider } from './antigravity-auth/native-chat-antigravity-auth'
import { useNativeChatInstallSlot } from './host-access/NativeChatInstallSlot'
import { useNativeChatComposerError } from './composer/controls/use-native-chat-composer-notice'
import { useNativeChatProvisionalLaunch } from './host-access/use-native-chat-provisional-launch'
import { NativeChatRowActionsProvider } from './messages/actions/NativeChatRowActionsProvider'
import { NativeChatQueuedMessageList } from './queue/NativeChatQueuedMessageList'
import { cancelStructuredPrompt } from './session/structured/writes/native-chat-structured-stop-controls'
import { useNativeChatBotHome } from './NativeChatBotHomeScope'
import { useNativeChatPaneFork } from '@/components/native-chat/messages/actions/use-native-chat-fork'
import { NativeChatRewindDialogHost } from '@/components/native-chat/messages/actions/NativeChatRewindDialog'
import { NativeChatDockTranscript } from './pane/dock/NativeChatDock'
import { structuredAgentLabel } from '@/lib/agent-session/launch/structured-agent-session-launch-label'
import { useNativeChatStructuredComposerTransport } from '@/components/native-chat/composer/submit/use-native-chat-structured-composer-transport'
import { NativeChatStructuredComposerTabStrips } from '@/components/native-chat/pane/actions/NativeChatStructuredComposerTabStrips'
import { nativeChatPaneHeader } from '@/components/native-chat/pane/actions/NativeChatPaneHeader'
import { NativeChatWorkerAutoCloseBanner } from '@/components/native-chat/worker-lifetime/NativeChatWorkerAutoCloseBanner'
import { useNativeChatHostOutage } from '@/components/native-chat/host-access/use-native-chat-host-outage'
import { useNativeChatHostOutageNotice } from '@/components/native-chat/host-access/use-native-chat-host-outage-notice'
import { useBotForWorkspace } from '@/components/bots/bot-workspace'
import { BotHomeNextActionsContext } from '@/components/bots/home-chat/BotHomeNextActions'
import { useNativeChatHostSendGate } from '@/components/native-chat/host-access/use-native-chat-host-send-gate'

import { pendingPromptsAllUnanswerableHere } from '../../../../shared/agent-session/requests/prompts/agent-session-approval-subject'
import { NativeChatHostSetupContext } from '@/components/native-chat/host-access/native-chat-host-setup'
import {
  NativeChatWorkerApprovalTimeline,
  nativeChatWorkerApprovalParty
} from './worker-approvals/NativeChatWorkerApprovals'

export function NativeChatStructuredSession(props: Omit<NativeChatStructuredViewProps, 'mode'>) {
  const { ownerWorktreeId, turnBot, bot: chatBot } = useBotChatOwner(props)
  const slackMirror = useNativeChatSlackMirror(chatBot, props.sessionId)
  const fileLinkContext = useNativeChatFileLinkContext(props.tabId)
  const provisionalLaunch = useNativeChatProvisionalLaunch(ownerWorktreeId, props.sessionId)
  const { hostExecution, paneKey, composerRef, questionAnswerInputRef, focusComposer, controller } =
    useNativeChatStructuredSessionController(props, provisionalLaunch, !!chatBot)
  const activeAgent = hostExecution.agent ?? props.agent
  const activeProps = activeAgent === props.agent ? props : { ...props, agent: activeAgent }
  useRecheckNativeChatFileLinksWhenTurnEnds(controller.isWorking)
  const { composerError, reportComposerError } = useNativeChatComposerError(
    controller.commandRefusalCauses,
    props.sessionId
  )
  const { optionPickerRequest, setOptionPickerRequest, transcriptResetCount } =
    useNativeChatSessionSwapState(props.sessionId, controller.epoch, controller.contextClear.clears)
  const signInIntent = useNativeChatSignInIntent(props.sessionId, activeAgent)
  const openModelPicker = (): void => {
    setOptionPickerRequest({ id: 'model', consume: () => setOptionPickerRequest(null) })
  }
  const historyPhase = structuredChatHistoryPhase(provisionalLaunch, controller)
  const hostOutage = useNativeChatHostOutage(props.target)
  const hostNotice = useNativeChatHostOutageNotice(hostOutage)
  // Only the live display merges private tail messages. Keep journal actions on the base session.
  const { session, base, listening } = useListeningChat(props, composerRef, [
    controller,
    historyPhase,
    activeAgent,
    hostOutage === null
  ])
  const agentLabel = structuredAgentLabel(activeAgent)
  const hostSendGate = useNativeChatHostSendGate(props.target, activeAgent, hostOutage)
  const hostHeld = hostSendGate.sendBlockedReason !== null
  const submits = useSubmitReveal(controller, provisionalLaunch.retry, hostHeld, focusComposer)
  const promptResponse = useStructuredPromptResponseHold(submits.respond)
  const { startFailures, deliveryNotices, readFailure } = useStructuredSessionDelivery(
    controller,
    submits,
    activeAgent,
    hostOutage
  )
  // Final read refusal replaces the pane because no existing action can succeed.
  const viewState = selectNativeChatViewState(session, { readRetries: readFailure?.final !== true })
  const imageRuntimeContext = useNativeChatImageRuntimeContext(props.tabId)
  const handOff = useNativeChatHandOff({
    pane: activeProps,
    directory: fileLinkContext,
    messages: controller.messages,
    epoch: controller.epoch,
    focusComposer
  })
  const paneCommands = useStructuredNativeChatPaneCommands({
    pane: activeProps,
    handOff,
    sessionContext: controller,
    ownerWorktreeId,
    composerRef,
    rewind: controller.rewind.surface,
    forwardContext: botMessageSource(chatBot, agentLabel)
  })
  const prompt = useBotLinkPrompt(props.sessionId, controller.prompts)
  // Unknown prompts leave the composer usable; a send starts a turn whose cancel can resolve them.
  const promptsUnanswerable = pendingPromptsAllUnanswerableHere(controller.prompts)
  // A bot's page whose server is down keeps its last read; the recovery card stands in for the composer.
  const pageBot = useBotForWorkspace(ownerWorktreeId ?? null)
  const botServerDown = pageBot !== null && hostOutage !== null && hostOutage.kind !== 'stopped'
  const subagents = useStructuredNativeChatSubagents({ ...activeProps, paneKey, controller })
  // A question takes the message box's place; an approval waits above it, so typing goes on.
  const promptHoldsComposer = prompt !== null && prompt.body.kind !== 'approval'
  const composerShown =
    (!promptHoldsComposer || promptsUnanswerable) && readFailure?.final !== true && !botServerDown
  const showStarterPrompts =
    props.isVisible &&
    viewState.kind === 'empty' &&
    historyPhase === 'known' &&
    composerShown &&
    prompt === null &&
    submits.queuedMessages.cards.length === 0 &&
    controller.submissions.length === 0
  const nextActions = useChatStarterActions(showStarterPrompts, chatBot, props.sessionId)
  // An owned prompt keeps its card; otherwise a missing program leaves the composer disabled.
  const sessionActive = hostExecution.phase === 'ready' || controller.turnId !== null
  const installLayout = viewState.kind === 'empty' ? 'hero' : 'strip'
  const install = useNativeChatInstallSlot(activeProps, agentLabel, installLayout, sessionActive)
  const surface = useNativeChatSurface({
    selectionSource: { messages: base.messages, working: controller.isWorking },
    tabId: props.tabId,
    sessionId: props.sessionId,
    isVisible: props.isVisible,
    isFocusedGroup: props.isFocusedGroup,
    composerRef,
    questionAnswerInputRef,
    transcriptRef: submits.messageListRef,
    fileLinkContext,
    composerReady: composerShown && install.slot.kind !== 'install',
    surfaceReady: !composerShown || install.slot.kind === 'install',
    conversationShown: viewState.kind === 'ready',
    ...paneCommands
  })
  const hostFind = useStructuredNativeChatHostFind(props.target, props.sessionId, controller)
  const forks = useNativeChatPaneFork(activeProps, controller, ownerWorktreeId)
  const transport = useNativeChatStructuredComposerTransport({
    props: activeProps,
    controller,
    forks,
    sendThroughLaunch: provisionalLaunch.sendThroughLaunch,
    starting: provisionalLaunch.starting,
    transportEnabled: provisionalLaunch.transportEnabled,
    worktreeId: ownerWorktreeId ?? undefined,
    optionPickerRequest,
    setOptionPickerRequest,
    switchBusy: hostExecution.stopping || submits.queuedMessages.cards.length > 0,
    hostPendingSwitch: hostExecution.pendingSwitch,
    onError: reportComposerError,
    reveal: submits,
    sendBlockedReason: hostSendGate.sendBlockedReason ?? install.sendBlockedReason,
    onSendAttempt: signInIntent.attemptSend,
    onProviderPicked: signInIntent.pickProvider
  })
  const continuation = useNativeChatInterruptedContinuation({
    ...controller,
    target: props.target,
    agent: activeAgent,
    sessionId: props.sessionId,
    isWorking: controller.isWorking || hostHeld,
    reportComposerError,
    focusComposer,
    transport
  })

  const bot = useNativeChatBotHome(base, controller, transport, ownerWorktreeId, hostExecution)

  const { setup, notices } = useNativeChatStructuredPaneNotices({
    props: activeProps,
    ownerWorktreeId,
    provisionalLaunch,
    submits,
    startFailures,
    controller,
    continuation,
    deliveryNotices,
    agentLabel,
    viewState,
    readFailure,
    composerError,
    install,
    sessionActive,
    hostSendGate,
    hostNotice: botServerDown ? null : hostNotice,
    botChat: !!chatBot,
    kickoffSignIn: bot.signInOwed,
    signInIntent,
    openModelPicker
  })
  const canAnswer = composerShown && !install.unavailableHint && !transport.sendBlockedReason
  const usageDock = {
    shown: !readFailure?.final,
    composerShown,
    answerablePrompt: prompt !== null && !promptsUnanswerable,
    rootRef: surface.rootRef,
    questionAnswerInputRef,
    focusComposer
  }
  const usageProviderProps = {
    recovery: controller,
    pane: activeProps,
    directory: fileLinkContext,
    view: continuation.view,
    dock: usageDock
  }
  return (
    <NativeChatAntigravityAuthProvider target={install.antigravityAuth}>
      <NativeChatSlackMirrorContext.Provider value={slackMirror}>
        <NativeChatStructuredSurface
          {...{ surface, transport, controller }}
          agent={activeAgent}
          enabled={composerShown && !provisionalLaunch.starting}
        >
          <ComposerFloatSlotProvider>
            <NativeChatSubagentSheetLayer {...subagents.layer}>
              {nativeChatPaneHeader(
                activeProps,
                ownerWorktreeId,
                surface.appearance.colorScheme,
                handOff
              )}
              <NativeChatWorkerAutoCloseBanner pane={activeProps} />
              <NativeChatDockTranscript>
                <NativeChatContextClearFade
                  clearing={controller.contextClear.clearing && viewState.kind !== 'error'}
                  overlay={
                    <NativeChatHostFindContext value={hostFind}>
                      <NativeChatSurfaceFindBar surface={surface} isVisible={props.isVisible} />
                    </NativeChatHostFindContext>
                  }
                >
                  {viewState.kind === 'empty' && nextActions.length > 0 ? null : viewState.kind !==
                    'ready' ? (
                    <NativeChatHistoryPlaceholder
                      kind={viewState.kind}
                      readFailure={readFailure}
                      cue={historyPhase !== 'unread'}
                      pane={{
                        slot: install.slot,
                        agent: activeAgent,
                        tabId: props.tabId,
                        showQuickTour:
                          showStarterPrompts &&
                          chatBot?.chatSessionId === props.sessionId &&
                          isDefaultSuperagent(chatBot)
                      }}
                    />
                  ) : (
                    <ListeningChatContext.Provider value={base.returnToLive ? null : listening}>
                      <NativeChatRowActionsProvider
                        pane={activeProps}
                        chat={submits.rows}
                        forks={forks}
                      >
                        <NativeChatKnotportStopContext.Provider value={continuation.view}>
                          <NativeChatHostSetupContext.Provider value={setup}>
                            <NativeChatWorkerApprovalTimeline
                              party={nativeChatWorkerApprovalParty(activeProps)}
                              target={props.target}
                            >
                              {(timedRows) => (
                                <NativeChatSubagentTranscripts
                                  find={surface.find}
                                  // A rewind or a /clear replaces the conversation; switching chats reuses the list.
                                  key={transcriptResetCount}
                                  paneKey={paneKey}
                                  ref={submits.messageListRef}
                                  session={session}
                                  {...structuredTranscriptState(controller)}
                                  isVisible={props.isVisible}
                                  expandSignal={false}
                                  awaitingInput={prompt === null ? null : 'shown'}
                                  stopping={bot.stopControls.stopping}
                                  structuredAttachments
                                  runtimeContext={imageRuntimeContext}
                                  deliveryNotices={deliveryNotices}
                                  {...{ turnBot, botHome: bot.kickoff, timedRows }}
                                />
                              )}
                            </NativeChatWorkerApprovalTimeline>
                          </NativeChatHostSetupContext.Provider>
                        </NativeChatKnotportStopContext.Provider>
                      </NativeChatRowActionsProvider>
                    </ListeningChatContext.Provider>
                  )}
                </NativeChatContextClearFade>
                {listening && <ListeningStrip key={listening.id} id={listening.id} />}
              </NativeChatDockTranscript>
              <NativeChatUsageLimitActionsProvider {...usageProviderProps}>
                {subagents.dock}
                <NativeChatPairedServerAskStack bot={chatBot} sessionId={props.sessionId} />
                {promptHoldsComposer ? null : (
                  <NativeChatStructuredComposerTabStrips
                    runtimeContext={imageRuntimeContext}
                    threadGoal={controller.threadGoal}
                    transport={transport}
                    isWorking={controller.isWorking}
                    isVisible={props.isVisible}
                    turnId={controller.turnId}
                    workingStartedAt={controller.workingStartedAt}
                    target={props.target}
                    focusComposer={focusComposer}
                  />
                )}
                {composerShown ? null : <NativeChatPromptSlotNotices notices={notices} />}
                {subagents.promptSlot(
                  <NativeChatStructuredPromptCard
                    key={prompt ? `${prompt.itemId}:${prompt.revision}` : undefined}
                    prompt={prompt}
                    promptResponse={promptResponse}
                    declineReply={{ send: transport.send, sessionId: props.sessionId, agentLabel }}
                    onCancel={() => cancelStructuredPrompt(controller, prompt)}
                    shouldFocus={!promptsUnanswerable && props.isVisible && props.isFocusedGroup}
                    answerInputRef={questionAnswerInputRef}
                    attachTo={{
                      target: props.target,
                      paneKey,
                      tabId: props.tabId,
                      worktreeId: ownerWorktreeId ?? undefined,
                      sessionId: props.sessionId,
                      runtimeEnvironmentId: transport.runtimeEnvironmentId
                    }}
                  />
                )}
                {asyncCard(activeProps, controller, base, transport, submits, canAnswer)}
                <NativeChatQueuedMessageList
                  controller={submits.queuedMessages}
                  chatWorktreeId={ownerWorktreeId ?? null}
                  agentName={agentLabel}
                  statedFailures={startFailures}
                  steerHeld={
                    bot.stopControls.stopping || hostHeld || hostExecution.pendingSwitch !== null
                  }
                  focusComposer={focusComposer}
                  editAttachTo={{ terminalTabId: props.tabId, agent: activeAgent, transport }}
                />
                <NativeSelectionDock>
                  <BotHomeNextActionsContext.Provider value={nextActions}>
                    <NativeChatStructuredDockFooter
                      pane={activeProps}
                      {...{ paneKey, composerRef, composerShown, showStarterPrompts }}
                      {...{ botServerDown, hostOutage, install, agentLabel }}
                      setupFailedInCard={viewState.kind === 'ready' && bot.setupFailed}
                      composerStopControls={bot.stopControls.composer}
                      turnId={controller.turnId}
                      steerHead={
                        bot.stopControls.stopping || hostExecution.pendingSwitch !== null
                          ? undefined
                          : submits.queuedMessages.steerHead
                      }
                      {...{ transport, notices }}
                      messages={base.messages}
                    />
                  </BotHomeNextActionsContext.Provider>
                </NativeSelectionDock>
              </NativeChatUsageLimitActionsProvider>
            </NativeChatSubagentSheetLayer>
          </ComposerFloatSlotProvider>
          {handOff.dialog}
          <NativeChatRewindDialogHost controller={controller.rewind.dialogController} />
        </NativeChatStructuredSurface>
      </NativeChatSlackMirrorContext.Provider>
    </NativeChatAntigravityAuthProvider>
  )
}
