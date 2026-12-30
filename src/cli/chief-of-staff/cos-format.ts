import type {
  ChiefOfStaffActivityEvent,
  ChiefOfStaffApprovalDigest,
  ChiefOfStaffAutomationFailureDigest,
  ChiefOfStaffConnectorReceipt,
  ChiefOfStaffConnectorStatus,
  ChiefOfStaffDelegation,
  ChiefOfStaffItemDigest,
  ChiefOfStaffOverview,
  ChiefOfStaffProposalDigest,
  ChiefOfStaffProposalPlan,
  ChiefOfStaffSessionDigest,
  ChiefOfStaffWatermark
} from '../../shared/bots/chief-of-staff-types'

function formatTimestamp(ms: number | null | undefined): string {
  if (!ms) {
    return 'none'
  }
  return new Date(ms).toISOString()
}

export function formatCosItems(items: readonly ChiefOfStaffItemDigest[]): string {
  if (items.length === 0) {
    return 'No matching items.'
  }
  const lines: string[] = []
  for (const item of items) {
    const waitingSuffix = item.waitingOn ? ` (waiting: ${item.waitingOn})` : ''
    lines.push(`#${item.number} [${item.status}] ${item.botName}: ${item.title}${waitingSuffix}`)
    for (const q of item.questions) {
      const options =
        q.options.length > 0
          ? ` | options: ${q.options
              .map((opt, idx) => (idx === q.recommended ? `${opt} (recommended)` : opt))
              .join(', ')}`
          : ''
      lines.push(`  Ask: ${q.prompt}${options}`)
    }
  }
  return lines.join('\n')
}

export function formatCosSessions(sessions: readonly ChiefOfStaffSessionDigest[]): string {
  if (sessions.length === 0) {
    return 'No matching sessions.'
  }
  const lines: string[] = []
  for (const session of sessions) {
    const agent = session.agent ? `/${session.agent}` : ''
    lines.push(
      `- [${session.sourceKind}:${session.sourceName}${agent}] ${session.title} (${session.sessionId}, ${formatTimestamp(session.updatedAt)})`
    )
    if (session.lastAsked) {
      lines.push(`  Asked: ${session.lastAsked}`)
    }
    if (session.lastReply) {
      lines.push(`  Reply: ${session.lastReply}`)
    }
  }
  return lines.join('\n')
}

export function formatCosActivity(result: {
  events: readonly ChiefOfStaffActivityEvent[]
  pendingApprovals: readonly ChiefOfStaffApprovalDigest[]
  failedAutomations: readonly ChiefOfStaffAutomationFailureDigest[]
}): string {
  const lines: string[] = []
  if (result.pendingApprovals.length > 0) {
    lines.push(`Pending write approvals (${result.pendingApprovals.length}):`)
    for (const approval of result.pendingApprovals) {
      lines.push(
        `- [${approval.connectorId}] ${approval.botName ?? approval.botId}: ${approval.action} — ${approval.summary} (${approval.id})`
      )
    }
  }
  if (result.failedAutomations.length > 0) {
    lines.push(`Failed automations (${result.failedAutomations.length}):`)
    for (const fail of result.failedAutomations) {
      lines.push(
        `- ${fail.automationName}${fail.botName ? ` (${fail.botName})` : ''}: ${fail.error}`
      )
    }
  }
  if (result.events.length > 0) {
    lines.push(`Activity events (${result.events.length}):`)
    for (const ev of result.events) {
      lines.push(`- [${ev.kind}] ${ev.source}: ${ev.title} — ${ev.summary}`)
    }
  }
  return lines.length > 0 ? lines.join('\n') : 'No recent activity.'
}

export function formatCosConnectors(result: {
  providers: readonly ChiefOfStaffConnectorStatus[]
  updates: readonly ChiefOfStaffConnectorReceipt[]
  syncedProviders: readonly string[]
}): string {
  const lines: string[] = []
  if (result.providers.length === 0) {
    lines.push('Connectors: none configured.')
  } else {
    lines.push(
      `Connectors (read-only${result.syncedProviders.length > 0 ? `, synced: ${result.syncedProviders.join(', ')}` : ''}):`
    )
    for (const provider of result.providers) {
      lines.push(
        `- ${provider.displayName} (${provider.accountLabel}): ${provider.status}, ${provider.indexedItemCount} indexed`
      )
    }
  }
  if (result.updates.length > 0) {
    lines.push(`Connector delta updates (${result.updates.length}, tainted external content):`)
    for (const doc of result.updates) {
      const url = doc.url ? ` ${doc.url}` : ''
      lines.push(`- [${doc.provider}:${doc.kind}] ${doc.title}${url}`)
      if (doc.snippet) {
        lines.push(`  ${doc.snippet}`)
      }
    }
  }
  return lines.join('\n')
}

export function formatCosDelegations(delegations: readonly ChiefOfStaffDelegation[]): string {
  if (delegations.length === 0) {
    return 'No tracked delegations.'
  }
  return delegations
    .map(
      (del) =>
        `- ${del.id} [${del.status}] -> ${del.targetBotName} (${del.delegationType}): ${del.subject}${del.targetItemNumber ? ` (#${del.targetItemNumber})` : ''}`
    )
    .join('\n')
}

export function formatCosWatermark(watermark: ChiefOfStaffWatermark | null): string {
  if (!watermark) {
    return 'Watermark: not set yet.'
  }
  return `Watermark: lastSweepAt=${formatTimestamp(watermark.lastSweepAt)}, seenKeys=${watermark.seenEventKeys.length}, updatedAt=${formatTimestamp(watermark.updatedAt)}`
}

export function formatCosProposals(proposals: readonly ChiefOfStaffProposalDigest[]): string {
  return proposals.length === 0
    ? 'No proposals waiting.'
    : proposals
        .map((proposal) => {
          const marks = [
            proposal.assignee ? `${proposal.assignee} would start on it` : '',
            proposal.urgent ? 'urgent' : '',
            proposal.snoozedUntil ? `snoozed until ${formatTimestamp(proposal.snoozedUntil)}` : '',
            proposal.sameAs ? `same as ${proposal.sameAs}` : ''
          ].filter(Boolean)
          return [
            `- ${proposal.id} ${proposal.botName}: ${proposal.title} (${[proposal.where, ...marks].join('; ')})`,
            ...(proposal.why ? [`  Why: ${proposal.why}`] : [])
          ].join('\n')
        })
        .join('\n')
}

const PLAN_WORDS = { accept: 'Go ahead', not_now: 'Not now', snooze: 'Snooze' } as const

export function formatCosProposalPlan({ actions, snoozeUntil }: ChiefOfStaffProposalPlan): string {
  return [
    'Shown to your owner. Nothing changes until they confirm:',
    ...actions.map(
      ({ action, botName, title, assignee }) =>
        `- ${PLAN_WORDS[action]}: ${title} (${botName}${assignee ? `, for ${assignee.botName}` : ''})${
          action === 'snooze' ? ` until ${formatTimestamp(snoozeUntil)}` : ''
        }`
    )
  ].join('\n')
}

export function formatCosOverview(overview: ChiefOfStaffOverview): string {
  const lines: string[] = []
  lines.push(
    `Chief of Staff overview (${formatTimestamp(overview.window.generatedAt)}) | since=${formatTimestamp(overview.window.since)} | newUpdates=${overview.window.hasNewUpdates ? overview.window.newEventKeys.length : 0}`
  )

  lines.push('')
  lines.push(`Bots (${overview.bots.length}):`)
  for (const bot of overview.bots) {
    const tag = bot.isChiefOfStaff ? ' [CoS]' : ''
    lines.push(
      `- ${bot.name}${tag} (${bot.agent}): ${bot.status}, chats=${bot.activeChatCount}, open=${bot.openItemCounts.total} (needsYou=${bot.openItemCounts.needsYou}, working=${bot.openItemCounts.inProgress}, waiting=${bot.openItemCounts.waiting})`
    )
  }

  if (overview.items.needsYou.length > 0) {
    lines.push('')
    lines.push(`Needs you (${overview.items.needsYou.length}):`)
    lines.push(formatCosItems(overview.items.needsYou))
  }

  if (overview.items.inProgress.length > 0) {
    lines.push('')
    lines.push(`In progress (${overview.items.inProgress.length}):`)
    lines.push(formatCosItems(overview.items.inProgress))
  }

  if (overview.items.waiting.length > 0) {
    lines.push('')
    lines.push(`Waiting (${overview.items.waiting.length}):`)
    lines.push(formatCosItems(overview.items.waiting))
  }

  if (overview.items.failedWorkers.length > 0 || overview.items.activeWorkers.length > 0) {
    lines.push('')
    lines.push(
      `Workers: active=${overview.items.activeWorkers.length}, failed=${overview.items.failedWorkers.length}`
    )
    for (const worker of [...overview.items.failedWorkers, ...overview.items.activeWorkers]) {
      lines.push(
        `- [${worker.status}] ${worker.botName ?? 'workspace'}: ${worker.title} (${worker.dispatchId})`
      )
    }
  }

  if (
    overview.activity.pendingApprovals.length > 0 ||
    overview.activity.failedAutomations.length > 0 ||
    overview.activity.events.length > 0
  ) {
    lines.push('')
    lines.push(formatCosActivity(overview.activity))
  }

  if (overview.connectors.providers.length > 0 || overview.connectors.updates.length > 0) {
    lines.push('')
    lines.push(formatCosConnectors(overview.connectors))
  }

  if (overview.sessions.length > 0) {
    lines.push('')
    lines.push(`Recent sessions (${overview.sessions.length}):`)
    lines.push(formatCosSessions(overview.sessions))
  }

  if (overview.delegations.length > 0) {
    lines.push('')
    lines.push(`Delegations (${overview.delegations.length}):`)
    lines.push(formatCosDelegations(overview.delegations))
  }

  return lines.join('\n')
}
