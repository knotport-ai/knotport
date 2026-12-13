// Presentational fixtures for the 4-direction unified inline delegation card and right-panel
// delegation fusion in Light & Dark themes.
import { defineFixture } from '../../component-fixtures/component-fixture'
import { FIXTURE_NOW } from '../../component-fixtures/fixture-people'
import {
  BotIdSchema,
  ConversationIdSchema,
  DelegationIdSchema,
  ServerMessageIdSchema
} from '../../../../shared/conversations/chat-view'
import type { DelegationView } from '../../../../shared/conversations/delegation-wire'
import { AccountIdSchema } from '../../../../shared/conversations/people'
import { fuseDelegationsWithBotItems } from './delegation-panel-fusion'
import { DelegationPanelRows } from './DelegationPanelRows'
import { InlineDelegationBlock, type DelegationParticipantDisplay } from './InlineDelegationBlock'

const SHU = AccountIdSchema.parse('acct_shu_000000000000000000000001')
const LIN = AccountIdSchema.parse('acct_lin_000000000000000000000002')
const CONV = ConversationIdSchema.parse('0193a700-1111-7000-8000-000000000099')
const BOT_REMEMBER = BotIdSchema.parse('bot_remember_anything')
const BOT_RESEARCH = BotIdSchema.parse('bot_research_helper')

const P_SHU: DelegationParticipantDisplay = { kind: 'person', id: SHU, name: 'Shu' }
const P_LIN: DelegationParticipantDisplay = { kind: 'person', id: LIN, name: 'Lin' }
const B_REMEMBER: DelegationParticipantDisplay = {
  kind: 'bot',
  id: BOT_REMEMBER,
  name: 'Remember anything',
  avatarSeed: 'remember-anything'
}
const B_RESEARCH: DelegationParticipantDisplay = {
  kind: 'bot',
  id: BOT_RESEARCH,
  name: 'Research helper',
  avatarSeed: 'research-helper',
  ownerName: 'Lin'
}

const NOOP_ACTIONS = {
  onAccept: () => undefined,
  onAskBack: () => undefined,
  onAnswer: () => undefined,
  onComplete: () => undefined,
  onDecline: () => undefined,
  onWithdraw: () => undefined,
  onStopBot: () => undefined
}

function makeDelegation(suffix: string, overrides: Partial<DelegationView>): DelegationView {
  return {
    id: DelegationIdSchema.parse(`0193a700-1111-7000-8000-0000000000${suffix}`),
    conversationId: CONV,
    originMessageId: ServerMessageIdSchema.parse(`0193a700-1111-7000-8000-0000000001${suffix}`),
    clientOperationId: `0193a700-1111-7000-8000-0000000002${suffix}`,
    fromKind: 'person',
    fromAccountId: SHU,
    fromBotId: null,
    toKind: 'bot',
    toAccountId: SHU,
    toBotId: BOT_REMEMBER,
    passedFromBotId: null,
    purpose: 'handoff',
    subject: 'Verify release notes before tag',
    details: 'Compare changelog entries against merged PRs since v0.9.0.',
    passToOwner: true,
    state: 'accepted',
    resumeTo: null,
    questionText: null,
    questionAskerKind: null,
    questionAskerId: null,
    resultText: null,
    resultAttachmentIds: [],
    declineReason: null,
    version: 1,
    createdAt: new Date(FIXTURE_NOW - 12_000).toISOString(),
    updatedAt: new Date(FIXTURE_NOW - 2_000).toISOString(),
    settledAt: null,
    ...overrides
  }
}

const D1_BOT_WORKING = makeDelegation('01', {
  fromKind: 'person',
  fromAccountId: SHU,
  toKind: 'bot',
  toAccountId: SHU,
  toBotId: BOT_REMEMBER,
  purpose: 'handoff',
  subject: 'Draft v1.5 release notes from merged PRs',
  state: 'accepted'
})

const D2_PASSED_TO_PERSON = makeDelegation('02', {
  fromKind: 'person',
  fromAccountId: LIN,
  toKind: 'person',
  toAccountId: SHU,
  toBotId: null,
  passedFromBotId: BOT_REMEMBER,
  purpose: 'handoff',
  subject: 'Approve production deploy to us-west',
  details: 'Requires signing key access on Shu host.',
  state: 'requested'
})

const D3_PERSON_ASKED_BACK = makeDelegation('03', {
  fromKind: 'person',
  fromAccountId: SHU,
  toKind: 'person',
  toAccountId: LIN,
  toBotId: null,
  purpose: 'handoff',
  subject: 'Review onboarding copy for unified groups',
  state: 'asked_back',
  resumeTo: 'requested',
  questionText: 'Should I review English only or Traditional Chinese too?',
  questionAskerKind: 'person',
  questionAskerId: LIN
})

const D4_BOT_TO_PERSON_ACCEPTED = makeDelegation('04', {
  fromKind: 'bot',
  fromAccountId: LIN,
  fromBotId: BOT_RESEARCH,
  toKind: 'person',
  toAccountId: SHU,
  toBotId: null,
  purpose: 'question',
  subject: 'Confirm retention window for closed group history',
  state: 'accepted'
})

const D5_COMPLETED_REPLY = makeDelegation('05', {
  fromKind: 'person',
  fromAccountId: SHU,
  toKind: 'bot',
  toAccountId: SHU,
  toBotId: BOT_REMEMBER,
  purpose: 'handoff',
  subject: 'Audit delegation wire schema against api-phase6.md',
  state: 'done',
  resultText:
    'All 11 routes, error codes, and snake_case snapshot fields match api-phase6.md with zero drift.',
  settledAt: new Date(FIXTURE_NOW - 1_000).toISOString()
})

export const allDirections = defineFixture({
  width: 680,
  render: () => (
    <div className="flex flex-col gap-5 bg-background p-6 text-foreground">
      <InlineDelegationBlock
        delegation={D1_BOT_WORKING}
        viewerAccountId={SHU}
        sender={P_SHU}
        receiver={B_REMEMBER}
        botStepLabel="Searching web"
        botStartedAt={FIXTURE_NOW - 12_000}
        actions={NOOP_ACTIONS}
      />
      <InlineDelegationBlock
        delegation={D2_PASSED_TO_PERSON}
        viewerAccountId={SHU}
        sender={P_LIN}
        receiver={P_SHU}
        passedFromBotName="Remember anything"
        actions={NOOP_ACTIONS}
      />
      <InlineDelegationBlock
        delegation={D3_PERSON_ASKED_BACK}
        viewerAccountId={SHU}
        sender={P_SHU}
        receiver={P_LIN}
        actions={NOOP_ACTIONS}
      />
      <InlineDelegationBlock
        delegation={D4_BOT_TO_PERSON_ACCEPTED}
        viewerAccountId={SHU}
        sender={B_RESEARCH}
        receiver={P_SHU}
        actions={NOOP_ACTIONS}
      />
      <InlineDelegationBlock
        delegation={D5_COMPLETED_REPLY}
        viewerAccountId={SHU}
        sender={P_SHU}
        receiver={B_REMEMBER}
        botWorkedSeconds={18}
        actions={NOOP_ACTIONS}
      />
    </div>
  )
})

export const panelFusion = defineFixture({
  width: 320,
  render: () => {
    const fused = fuseDelegationsWithBotItems(
      [D2_PASSED_TO_PERSON, D3_PERSON_ASKED_BACK, D4_BOT_TO_PERSON_ACCEPTED, D5_COMPLETED_REPLY],
      [],
      SHU
    )
    return (
      <div className="bg-background p-4 text-foreground">
        <DelegationPanelRows
          fused={fused}
          viewerAccountId={SHU}
          resolvePersonName={(id) => (id === SHU ? 'Shu' : id === LIN ? 'Lin' : id)}
          resolveBotName={(id) => (id === BOT_REMEMBER ? 'Remember anything' : 'Research helper')}
          busyId={null}
          actions={NOOP_ACTIONS}
        />
      </div>
    )
  }
})
