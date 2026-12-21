import { claudeVersionedModel } from './claude-model-lineup'

// Claude Code 2.1.315 and later give this reason on a disabled row for a model released after them.
// They still run the model when `--model` or `set_model` names it: 2.1.335 and 2.1.352 both run
// Opus 5.6 and Sonnet 5.6. Only their own picker refuses.
const NEWER_THAN_CLI = 'Not supported in this version of Claude Code'

/**
 * A `list_models` row as Knotport offers it, or null when it must not reach `--model`: placeholders and
 * models the account or organization can't use stay out. A model newer than the CLI stays in, without
 * the CLI's refusal as its description and without Fast, which only a CLI that knows the model can confirm.
 */
export function offeredClaudeRow(row: Record<string, unknown>): Record<string, unknown> | null {
  if (row.disabled !== true) {
    return row
  }
  const { disabled: _disabled, description, ...offered } = row
  const newerThanCli =
    typeof description === 'string' &&
    description.startsWith(NEWER_THAN_CLI) &&
    typeof row.value === 'string' &&
    claudeVersionedModel(row.value.trim()) !== null
  return newerThanCli ? { ...offered, supportsFastMode: false } : null
}
