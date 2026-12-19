/**
 * Markdown rendering for `harness-audit.mjs` proposals: per-arm metric deltas,
 * regression findings, and the illustrative (never applied) override patch.
 */

function formatMetricValue(metric, value) {
  if (value === null || value === undefined) {
    return 'n/a'
  }
  if (metric === 'passPow3' || metric === 'cacheHitRate') {
    return `${(value * 100).toFixed(1)}%`
  }
  if (metric === 'usdPerResolved') {
    return `$${value.toFixed(4)}`
  }
  if (metric === 'wallClockP95') {
    return `${value} ms`
  }
  return String(value)
}

function formatDeltaCell(evalRow) {
  if (evalRow.delta === null) {
    return 'n/a'
  }
  const flag = evalRow.regressed ? ' **REGRESSED**' : ''
  if (evalRow.metric === 'passPow3' || evalRow.metric === 'cacheHitRate') {
    const pp = (evalRow.delta * 100).toFixed(1)
    return `${evalRow.delta > 0 ? '+' : ''}${pp}pp${flag}`
  }
  if (evalRow.pctDelta !== null) {
    return `${evalRow.pctDelta > 0 ? '+' : ''}${evalRow.pctDelta.toFixed(1)}%${flag}`
  }
  return `${evalRow.delta > 0 ? '+' : ''}${evalRow.delta}${flag}`
}

/**
 * Render a human-reviewable Markdown proposal report from a harness audit JSON
 * payload.
 */
export function renderHarnessAuditMarkdown(proposal) {
  const lines = [
    '# KP-Bench Harness Audit Proposal (Read-Only)',
    '',
    '> **Mode:** `proposal-only` (`toolFree: true`, `autoApplied: false`). No repository files or `config/harness-profiles.jsonc` entries were modified. Open a human-reviewed PR to apply any accepted adjustment.',
    '',
    `- **Generated At:** ${proposal.generatedAt}`,
    `- **Status:** \`${proposal.status}\` (${proposal.findings.length} regression finding(s))`,
    `- **Baseline Harness SHA:** \`${proposal.baseline.harnessSha ?? 'unpinned'}\` (publishable=${String(!proposal.baseline.unpublishable)})`,
    `- **Candidate Harness SHA:** \`${proposal.candidate.harnessSha ?? 'unpinned'}\` (publishable=${String(!proposal.candidate.unpublishable)})`,
    `- **Compared Arms:** ${proposal.sharedArms.length > 0 ? proposal.sharedArms.join(', ') : '(none)'}`
  ]

  if (proposal.addedArms.length > 0) {
    lines.push(`- **Added Arms (not paired):** ${proposal.addedArms.join(', ')}`)
  }
  if (proposal.removedArms.length > 0) {
    lines.push(`- **Removed Arms (not paired):** ${proposal.removedArms.join(', ')}`)
  }

  lines.push(
    '',
    '## Regression Bands',
    '',
    `- \`passPow3\`: drop > ${(proposal.thresholds.passPow3Drop * 100).toFixed(1)}pp`,
    `- \`tokensPerResolved\`: increase > +${proposal.thresholds.tokensPerResolvedIncreasePct}%`,
    `- \`usdPerResolved\`: increase > +${proposal.thresholds.usdPerResolvedIncreasePct}%`,
    `- \`cacheHitRate\`: drop > ${(proposal.thresholds.cacheHitRateDrop * 100).toFixed(1)}pp (skipped when unreported)`,
    `- \`wallClockP95\`: increase > +${proposal.thresholds.wallClockP95IncreasePct}%`,
    `- \`humanTurns\`: increase > +${proposal.thresholds.humanTurnsIncrease}`
  )

  lines.push('', '## Per-Arm Comparison', '')
  if (proposal.armComparisons.length === 0) {
    lines.push('_No overlapping arms found between baseline and candidate scorecards._')
  } else {
    lines.push(
      '| Arm | Pass^3 (Delta) | Tokens/Resolved (Delta) | USD/Resolved (Delta) | Cache Hit (Delta) | Wall P95 (Delta) | Human Turns (Delta) |',
      '| --- | --- | --- | --- | --- | --- | --- |'
    )
    for (const row of proposal.armComparisons) {
      const m = row.metrics
      lines.push(
        `| ${row.arm} | ${formatMetricValue('passPow3', m.passPow3.candidate)} (${formatDeltaCell(m.passPow3)}) | ${formatMetricValue('tokensPerResolved', m.tokensPerResolved.candidate)} (${formatDeltaCell(m.tokensPerResolved)}) | ${formatMetricValue('usdPerResolved', m.usdPerResolved.candidate)} (${formatDeltaCell(m.usdPerResolved)}) | ${formatMetricValue('cacheHitRate', m.cacheHitRate.candidate)} (${formatDeltaCell(m.cacheHitRate)}) | ${formatMetricValue('wallClockP95', m.wallClockP95.candidate)} (${formatDeltaCell(m.wallClockP95)}) | ${formatMetricValue('humanTurns', m.humanTurns.candidate)} (${formatDeltaCell(m.humanTurns)}) |`
      )
    }
  }

  lines.push('', '## Regression Findings & Proposals', '')
  if (proposal.findings.length === 0) {
    lines.push('All compared arms remained within configured regression bands.')
  } else {
    for (const finding of proposal.findings) {
      lines.push(
        `### ${finding.findingId}: \`${finding.arm}\` — \`${finding.metric}\` (${finding.severity})`,
        '',
        `- **Baseline -> Candidate:** ${formatMetricValue(finding.metric, finding.baseline)} -> ${formatMetricValue(finding.metric, finding.candidate)} (threshold: ${finding.threshold})`,
        `- **Target File:** \`${finding.targetFile}\``,
        `- **Recommended Knob:** \`${finding.recommendedKnob}\``,
        `- **Proposal:** ${finding.proposedChange}`,
        ''
      )
    }
  }

  if (proposal.proposedHarnessProfilePatch) {
    lines.push(
      '## Illustrative `config/harness-profiles.jsonc` Override Patch (Not Applied)',
      '',
      '```json',
      JSON.stringify(
        {
          overridesToAppend: proposal.proposedHarnessProfilePatch.proposedOverridesToAppend
        },
        null,
        2
      ),
      '```',
      '',
      'Before applying any override in a PR, verify the bundled fallback copy matches `config/harness-profiles.jsonc` and re-run `vitest run src/shared/harness/harness-profile-catalog.test.ts`.'
    )
  }

  lines.push('')
  return lines.join('\n')
}
