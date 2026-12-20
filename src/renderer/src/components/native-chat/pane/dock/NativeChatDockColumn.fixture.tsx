import { useState } from 'react'
import { defineFixture } from '@/component-fixtures/component-fixture'
import { nativeChatAppearanceStyle } from '../../appearance/native-chat-appearance-style'
import { NativeChatDock } from './NativeChatDock'
import { NativeChatQuestionCard } from '../../prompts/NativeChatQuestionCard'
import { NativeChatApprovalCard } from '../../prompts/NativeChatApprovalCard'
import { NativeChatQueuedMessageList } from '../../queue/NativeChatQueuedMessageList'
import { NativeChatComposer } from '../../composer/NativeChatComposer'
import type { StructuredAgentSessionQueuedMessagesController } from '../../queue/use-structured-agent-session-queued-messages'

const queue: StructuredAgentSessionQueuedMessagesController = {
  cards: [
    {
      messageId: 'review',
      position: 0,
      state: 'waiting',
      hold: 'turn',
      text: 'Check the keyboard focus in both themes.'
    }
  ],
  queueCapable: true,
  holds: () => false,
  agentMail: [],
  agentMailEditable: () => false,
  mailLeads: false,
  stopping: false,
  clearCapable: false,
  pause: null,
  resume: async () => false,
  clear: async () => false,
  queuePending: null,
  pending: () => null,
  steer: async () => {},
  remove: async () => {},
  editCapable: true,
  editor: undefined,
  edit: async () => {},
  steerHead: undefined,
  isWorking: false
}

function AlignedDock() {
  const [skip, setSkip] = useState(false)
  return (
    <div
      data-native-chat-root=""
      className="native-chat-appearance flex h-[680px] flex-col bg-chat-pane"
      style={nativeChatAppearanceStyle({})}
    >
      <div className="flex-1" />
      <NativeChatDock>
        {!skip ? (
          <NativeChatQuestionCard
            allowOther={false}
            prompt={{
              questions: [
                {
                  question: 'Where should the indicator appear?',
                  multiSelect: false,
                  options: [{ label: 'Trailing indicator' }, { label: 'Beside the title' }]
                }
              ]
            }}
            onAnswer={() => {}}
            onCancel={() => setSkip(true)}
            onCollapse={() => {}}
          />
        ) : null}
        <NativeChatApprovalCard
          approval={{ title: 'Review this change?', options: [{ label: 'Deny', send: 'deny' }] }}
          placement="stacked"
          onChoose={() => {}}
        />
        <NativeChatQueuedMessageList controller={queue} chatWorktreeId={null} />
        <NativeChatComposer
          terminalTabId="queue-fixture-tab"
          paneKey="queue-fixture-pane"
          targetPtyId={null}
          agent="claude"
        />
      </NativeChatDock>
    </div>
  )
}

export const alignedDock = defineFixture({ width: 769, render: () => <AlignedDock /> })
