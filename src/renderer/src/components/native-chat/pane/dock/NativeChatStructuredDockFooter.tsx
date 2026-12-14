import { useState, type RefObject } from 'react'
import { BotServerOutageCard } from '@/components/bots/BotServerOutageCard'
import CloseTerminalDialog from '@/components/terminal-pane/layout/close/CloseTerminalDialog'
import { structuredAgentSessionDraftScopeKey } from '@/components/native-chat/drafts/native-chat-draft-scope'
import { NativeChatComposer } from '../../composer/NativeChatComposer'
import { NativeChatBotGithubSetup } from '../../NativeChatBotGithubSetup'
import { useNativeChatTabOwnerWorktreeId } from '../ownership/use-native-chat-tab-owner'
import { useBotChatIdentity } from '@/components/bots/use-bot-chat-identity'
import type { NativeChatComposerHandle } from '../../composer/native-chat-composer-types'
import { NativeChatInstallSlot } from '../../host-access/NativeChatInstallSlot'
import type { NativeChatStructuredViewProps } from '../../native-chat-view-types'
import { NativeChatDockStandaloneJoinedCardSlot } from './native-chat-dock-joined-card'

type ComposerProps = Parameters<typeof NativeChatComposer>[0]

/** Bottom of a structured chat's dock: standalone joined card (when no joinable surface is shown),
 *  bot server outage recovery, agent install slot, and the chat composer. */
export function NativeChatStructuredDockFooter({
  pane,
  paneKey,
  composerRef,
  composerShown,
  showStarterPrompts,
  botServerDown,
  hostOutage,
  install,
  agentLabel,
  setupFailedInCard,
  composerStopControls,
  turnId,
  steerHead,
  transport,
  notices,
  messages
}: {
  pane: Omit<NativeChatStructuredViewProps, 'mode'>
  paneKey: string
  composerRef: RefObject<NativeChatComposerHandle | null>
  composerShown: boolean
  showStarterPrompts?: boolean
  botServerDown: boolean
  hostOutage: Parameters<typeof BotServerOutageCard>[0]['outage'] | null
  install: Parameters<typeof NativeChatInstallSlot>[0]['install'] & {
    unavailableHint?: string
  }
  agentLabel: string
  setupFailedInCard: boolean
  composerStopControls: Partial<ComposerProps>
  turnId: string | null
  steerHead: ComposerProps['steerHead']
  transport: ComposerProps['structuredTransport']
  notices: ComposerProps['notices']
  messages: NonNullable<ComposerProps['recallSource']>['messages']
}): React.JSX.Element {
  const [stopRequest, setStopRequest] = useState<{
    sessionId: string
    turnId: string | null
  } | null>(null)
  const workspaceId = useNativeChatTabOwnerWorktreeId(pane.tabId)
  const bot = useBotChatIdentity(workspaceId, pane.sessionId, pane.target)
  const { onStop } = composerStopControls
  const confirmStop =
    composerShown &&
    pane.isVisible &&
    onStop !== undefined &&
    stopRequest?.sessionId === pane.sessionId &&
    stopRequest.turnId === turnId
  if (stopRequest && !confirmStop) {
    setStopRequest(null)
  }
  return (
    <>
      <NativeChatDockStandaloneJoinedCardSlot />
      {botServerDown && hostOutage ? (
        <BotServerOutageCard key={hostOutage.environmentId} outage={hostOutage} />
      ) : null}
      {composerShown && (
        <NativeChatInstallSlot
          install={install}
          agentLabel={agentLabel}
          inCard={setupFailedInCard}
        />
      )}
      {composerShown && transport && !transport.sendBlockedReason && !setupFailedInCard ? (
        <NativeChatBotGithubSetup
          bot={bot}
          sessionId={pane.sessionId}
          agent={pane.agent}
          target={pane.target}
          options={transport.optionSnapshot}
        />
      ) : null}
      {composerShown ? (
        <NativeChatComposer
          ref={composerRef}
          showStarterPrompts={showStarterPrompts}
          terminalTabId={pane.tabId}
          paneKey={paneKey}
          draftScopeKey={structuredAgentSessionDraftScopeKey(pane.sessionId)}
          targetPtyId={null}
          agent={pane.agent}
          {...composerStopControls}
          onStop={onStop ? () => setStopRequest({ sessionId: pane.sessionId, turnId }) : undefined}
          unavailableHint={install.unavailableHint}
          steerHead={steerHead}
          structuredTransport={transport}
          notices={notices}
          recallSource={{ messages, withoutImageMarkers: true }}
        />
      ) : null}
      {/* Keep the dialog mounted through dismissal so it can restore focus to the opener. */}
      <CloseTerminalDialog
        open={confirmStop}
        copyKind="chat-agent"
        onCancel={() => setStopRequest(null)}
        onConfirm={() => {
          setStopRequest(null)
          if (confirmStop) {
            onStop()
          }
        }}
      />
    </>
  )
}
