// `list_models` rows as Claude Code 2.1.354 and 2.1.352 answered them on December 21, 2026.

const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max']

type ClaudeCliRow = {
  value: string
  resolvedModel: string
  displayName: string
  description: string
  [capability: string]: unknown
}

function row(
  value: string,
  resolvedModel: string,
  displayName: string,
  description: string,
  extra: Record<string, unknown> = {}
): ClaudeCliRow {
  return {
    value,
    resolvedModel,
    displayName,
    description,
    supportsEffort: true,
    supportedEffortLevels: EFFORTS,
    supportsAdaptiveThinking: true,
    supportsAutoMode: true,
    ...extra
  }
}

const OPUS = 'For complex work and everyday tasks'
const FABLE = 'For your toughest challenges'
const SONNET = 'Most efficient for simpler tasks'
const HAIKU = 'Fastest for quick answers'
const FAST = { supportsFastMode: true }
const OVERFLOW = { overflow: true }

const OLDER_ROWS: readonly ClaudeCliRow[] = [
  row('claude-fable-5-1', 'claude-fable-5-1', 'Fable 5.1', FABLE, OVERFLOW),
  {
    value: 'claude-haiku-4-5-20251001',
    resolvedModel: 'claude-haiku-4-5-20251001',
    displayName: 'Haiku 4.5',
    description: HAIKU,
    ...OVERFLOW
  },
  row('claude-sonnet-5', 'claude-sonnet-5', 'Sonnet 5', SONNET, OVERFLOW),
  row('claude-opus-5', 'claude-opus-5', 'Opus 5', OPUS, { ...OVERFLOW, ...FAST }),
  row('claude-fable-5', 'claude-fable-5', 'Fable 5', FABLE, OVERFLOW),
  row('claude-opus-4-8', 'claude-opus-4-8', 'Opus 4.8', OPUS, { ...OVERFLOW, ...FAST }),
  row('claude-opus-4-7', 'claude-opus-4-7', 'Opus 4.7', OPUS, OVERFLOW),
  row('claude-opus-4-6', 'claude-opus-4-6', 'Opus 4.6', OPUS, {
    ...OVERFLOW,
    supportedEffortLevels: ['low', 'medium', 'high', 'max']
  })
]

/** The first CLI that runs Opus 5.6 and Sonnet 5.6. It lists each 5.5 model beside its successor. */
export const CLAUDE_2_1_354_ROWS: readonly ClaudeCliRow[] = [
  row('default', 'claude-opus-5-6', 'Default (recommended)', `Opus 5.6 · ${OPUS}`),
  row('opus', 'claude-opus-5-6', 'Opus 5.6', OPUS),
  row('claude-opus-5-5', 'claude-opus-5-5', 'Opus 5.5', OPUS, FAST),
  row('fable', 'claude-fable-5-2', 'Fable 5.2', FABLE, FAST),
  row('sonnet', 'claude-sonnet-5-6', 'Sonnet 5.6', SONNET),
  row('claude-sonnet-5-5', 'claude-sonnet-5-5', 'Sonnet 5.5', SONNET),
  row('haiku', 'claude-haiku-5-5', 'Haiku 5.5', HAIKU),
  ...OLDER_ROWS
]

/** A model released after the CLI, which names it only to say it needs an update. */
export function newerThanCliRow(
  id: string,
  displayName: string,
  extra: Record<string, unknown> = {}
): ClaudeCliRow {
  return row(id, id, displayName, 'Not supported in this version of Claude Code', {
    ...extra,
    disabled: true
  })
}

/** One release earlier: the 5.6 models are named but disabled, and the aliases still run 5.5. */
export const CLAUDE_2_1_352_ROWS: readonly ClaudeCliRow[] = [
  row('default', 'claude-opus-5-5', 'Default (recommended)', `Opus 5.5 · ${OPUS}`, FAST),
  row('opus', 'claude-opus-5-5', 'Opus 5.5', OPUS, FAST),
  row('fable', 'claude-fable-5-2', 'Fable 5.2', FABLE, FAST),
  row('sonnet', 'claude-sonnet-5-5', 'Sonnet 5.5', SONNET),
  row('haiku', 'claude-haiku-5-5', 'Haiku 5.5', HAIKU),
  ...OLDER_ROWS,
  newerThanCliRow('claude-opus-5-6', 'Opus 5.6', FAST),
  newerThanCliRow('claude-sonnet-5-6', 'Sonnet 5.6')
]

export function claudeListModelsReply(rows: readonly ClaudeCliRow[]): string {
  return `${JSON.stringify({
    type: 'control_response',
    response: { subtype: 'success', response: { models: rows } }
  })}\n`
}
