// Markdown twin of a KP-Bench scorecard.
import { renderPairwiseMarkdown } from './pairwise-comparison.mjs'

function formatPercent(rate) {
  return `${(rate * 100).toFixed(1)}%`
}

function formatWilson(interval) {
  return `[${interval[0]}%, ${interval[1]}%]`
}

function formatOptionalNumber(value, suffix = '') {
  return value === null || value === undefined ? 'n/a' : `${value}${suffix}`
}

function formatUsd(bucket) {
  const usd = formatOptionalNumber(bucket.usdPerAttempt)
  return bucket.unreportedPricing ? `${usd} (unpriced trials)` : usd
}

function renderValidityMarkdown(validity) {
  if (!validity) {
    return []
  }
  const lines = [
    '',
    '## Validity Gates',
    '',
    `Run is **${validity.valid ? 'valid' : 'void'}**.`,
    '',
    '| Gate | Status | Detail |',
    '| --- | --- | --- |'
  ]
  for (const [gate, result] of Object.entries(validity.gates)) {
    lines.push(`| ${gate} | ${result.status} | ${result.reason} |`)
  }
  return lines
}

/**
 * Render a GitHub-Flavored Markdown twin for a KP-Bench scorecard.
 */
export function renderScorecardMarkdown(scorecard) {
  const lines = [
    '# KP-Bench Scorecard',
    '',
    `- **Publishable:** ${scorecard.unpublishable ? 'No (`unpublishable: true`)' : 'Yes'}`,
    `- **Schema Version:** ${scorecard.schemaVersion}`,
    `- **Bench SHA:** \`${scorecard.benchSha ?? 'unpinned'}\``,
    `- **Harness SHA:** \`${scorecard.harnessSha ?? 'unpinned'}\``,
    `- **Price Table Date:** \`${scorecard.priceTableDate ?? 'unpinned'}\``,
    `- **Price Table SHA:** \`${scorecard.priceTableSha ?? 'unpinned'}\``,
    `- **Trials per Task (k):** ${scorecard.run.k}`,
    `- **Host:** ${scorecard.run.host.os} (${scorecard.run.host.cpuThreads} threads, ${scorecard.run.host.memoryMiB} MiB RAM)`,
    `- **Started At:** ${scorecard.run.startedAt}`
  ]

  if (scorecard.unpublishable && scorecard.unpublishableReasons?.length > 0) {
    lines.push('', '## Unpublishable Reasons', '')
    for (const reason of scorecard.unpublishableReasons) {
      lines.push(`- ${reason}`)
    }
  }

  lines.push('', '## Summary by Arm', '')
  const armEntries = Object.entries(scorecard.aggregates.byArm)
  if (armEntries.length === 0) {
    lines.push('_No trial results recorded._')
  } else {
    lines.push(
      '| Arm | Tasks | Trials | Pass^3 | Pass@1 | Wilson 95% | Tokens / Resolved | USD / Attempt | USD / Resolved | Cache Hit | Wall P50 (ms) |',
      '| --- | ---: | ---: | ---: | ---: | --- | ---: | ---: | ---: | ---: | ---: |'
    )
    for (const [armId, bucket] of armEntries) {
      lines.push(
        `| ${armId} | ${bucket.tasks} | ${bucket.trials} | ${formatPercent(bucket.passPow3Rate)} | ${formatPercent(bucket.passAt1)} | ${formatWilson(bucket.wilson95)} | ${formatOptionalNumber(bucket.tokensPerResolved)} | ${formatUsd(bucket)} | ${formatOptionalNumber(bucket.usdPerResolved, '')} | ${bucket.cacheHitRate === null ? 'n/a' : formatPercent(bucket.cacheHitRate)} | ${formatOptionalNumber(bucket.wallClockP50Ms)} |`
      )
    }
  }

  lines.push(...renderPairwiseMarkdown(scorecard.aggregates.pairwise))
  lines.push(...renderValidityMarkdown(scorecard.validity))

  lines.push('', '## Summary by Track', '')
  const trackEntries = Object.entries(scorecard.aggregates.byTrack)
  if (trackEntries.length === 0) {
    lines.push('_No track aggregates recorded._')
  } else {
    lines.push(
      '| Track | Tasks | Trials | Pass^3 | Pass@1 | Wilson 95% |',
      '| --- | ---: | ---: | ---: | ---: | --- |'
    )
    for (const [track, bucket] of trackEntries) {
      lines.push(
        `| ${track} | ${bucket.tasks} | ${bucket.trials} | ${formatPercent(bucket.passPow3Rate)} | ${formatPercent(bucket.passAt1)} | ${formatWilson(bucket.wilson95)} |`
      )
    }
  }

  lines.push('', '## Per-Task Results', '')
  if (scorecard.results.length === 0) {
    lines.push('_No per-task results recorded._')
  } else {
    lines.push(
      '| Task ID | Track | Arm | Trials | Pass^3 | Pass@1 | Wilson 95% |',
      '| --- | --- | --- | ---: | --- | ---: | --- |'
    )
    for (const result of scorecard.results) {
      lines.push(
        `| ${result.taskId} | ${result.track ?? 'n/a'} | ${result.arm} | ${result.trials.length} | ${result.passPow3 ? 'PASS' : 'FAIL'} | ${formatPercent(result.passAt1)} | ${formatWilson(result.wilson95)} |`
      )
    }
  }

  if (scorecard.notes.length > 0) {
    lines.push('', '## Notes', '')
    for (const note of scorecard.notes) {
      lines.push(`- ${note}`)
    }
  }

  lines.push('')
  return lines.join('\n')
}
