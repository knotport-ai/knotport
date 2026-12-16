import { AGENT_JOURNAL_THREAD_SCOPE } from '../../../../shared/agent-session/journal/agent-session-journal-types'
import { agentJournalSubmissionKey } from '../../../../shared/agent-session/journal/agent-session-journal-item-key'
import { AGENT_SESSION_HARNESS_SWITCHED_PRESENTATION } from '../../../../shared/agent-session/lifecycle/provider-switch/agent-session-provider-switch'
import type { AgentSessionRecord } from '../../../../shared/agent-session/lifecycle/agent-session-record'
import type { StructuredAgentId } from '../../../../shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle'
import type { AgentSessionJournal } from '../../agent-session-journal/journal-store'
import { providerDisplayName } from './structured-agent-session-provider-handoff'

export async function appendHarnessSwitchDivider(
  journal: AgentSessionJournal,
  args: {
    dividerItemId: string
    fromProvider: string
    toProvider: StructuredAgentId
    toModel?: string
    fence: number
  }
): Promise<void> {
  await journal.appendItem(
    { provider: 'knotport', clientMessageId: args.dividerItemId },
    {
      kind: 'status',
      presentation: AGENT_SESSION_HARNESS_SWITCHED_PRESENTATION,
      text: `Switched from ${providerDisplayName(args.fromProvider)} to ${providerDisplayName(args.toProvider)}`,
      harnessSwitch: {
        fromAgent: args.fromProvider,
        toAgent: args.toProvider,
        ...(args.toModel ? { toModel: args.toModel } : {})
      }
    },
    { fence: args.fence, turnScope: AGENT_JOURNAL_THREAD_SCOPE }
  )
}

/** Heals a divider omitted if the process crashed between committing the switch record and appending the divider. */
export async function ensureCommittedProviderSwitchDivider(
  journal: AgentSessionJournal,
  record: AgentSessionRecord
): Promise<boolean> {
  const receipt = record.committedProviderSwitches?.at(-1)
  if (
    receipt &&
    receipt.dividerItemId &&
    receipt.operationId === record.providerContextBoundary?.operationId
  ) {
    if (await journal.reads.itemBody(agentJournalSubmissionKey(receipt.dividerItemId))) {
      return false
    }
    await appendHarnessSwitchDivider(journal, {
      dividerItemId: receipt.dividerItemId,
      fromProvider: receipt.fromProvider,
      toProvider: receipt.toProvider,
      toModel: receipt.options?.model,
      fence: receipt.fence
    })
    return true
  }
  const handoff = record.providerHandoff
  if (
    !handoff?.dividerItemId ||
    (await journal.reads.itemBody(agentJournalSubmissionKey(handoff.dividerItemId)))
  ) {
    return false
  }
  await appendHarnessSwitchDivider(journal, {
    dividerItemId: handoff.dividerItemId,
    fromProvider: handoff.fromProvider,
    toProvider: record.provider,
    toModel: record.options?.model,
    fence: record.lease.runtimeFence
  })
  return true
}
