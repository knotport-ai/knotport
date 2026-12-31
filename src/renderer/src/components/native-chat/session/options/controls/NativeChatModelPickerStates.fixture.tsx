import { useMemo, useState } from 'react'
import { defineFixture } from '../../../../../component-fixtures/component-fixture'
import { NativeChatSessionOptionPickers } from './NativeChatSessionOptionPickers'
import type { AgentPickerEntry } from '../../../../../../../shared/agent-launch/picker/agent-launch-picker'
import type { AgentSessionPendingProviderSwitchSummary } from '../../../../../../../shared/agent-session/agent-session-wire'
import type { AgentSessionModelOption } from '../../../../../../../shared/agent-session/options/model-catalog/agent-session-model-option'
import type {
  SessionOptionDescriptor,
  SessionOptionsSurface,
  SessionOptionValue
} from '../../../../../../../shared/native-chat/input/native-chat-session-options'

// One live composer whose picker can be browsed through every state: levels with Ultracode and Fast,
// eight levels with Fast, no levels at all, a list on its way, an empty search and a queued switch.

const levels = (...values: string[]) => values.map((value) => ({ value, label: value }))
const FIVE = levels('low', 'medium', 'high', 'xhigh', 'max')
// The agent's own default leads these in the picker, for eight stops.
const SEVEN = levels('minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra')

type LiveModel = { value: string; label: string; efforts: typeof FIVE; fast: boolean }
const LIVE_MODELS: LiveModel[] = [
  {
    value: 'sonnet-5-6',
    label: 'Sonnet 5.6',
    efforts: [...FIVE, ...levels('ultracode')],
    fast: true
  },
  { value: 'sonnet-5-5', label: 'Sonnet 5.5', efforts: FIVE, fast: true },
  { value: 'sonnet-5', label: 'Sonnet 5', efforts: FIVE.slice(0, 3), fast: false },
  { value: 'haiku-4-5', label: 'Haiku 4.5', efforts: [], fast: false }
]

const base = { transport: 'agent-session', settable: true, valueSource: 'reported' } as const

function liveSnapshot(values: Record<string, SessionOptionValue>): SessionOptionDescriptor[] {
  const model = LIVE_MODELS.find(({ value }) => value === values.model) ?? LIVE_MODELS[0]
  return [
    {
      ...base,
      id: 'model',
      label: 'Model',
      category: 'model',
      kind: {
        type: 'select',
        currentValue: model.value,
        choices: LIVE_MODELS.map(({ value, label }) => ({ value, label }))
      }
    },
    ...(model.efforts.length > 0
      ? [
          {
            ...base,
            id: 'effort',
            label: 'Effort',
            category: 'thought_level',
            kind: {
              type: 'select',
              currentValue: String(values.effort),
              choices: model.efforts
            }
          } satisfies SessionOptionDescriptor
        ]
      : []),
    ...(model.fast
      ? [
          {
            ...base,
            id: 'fastMode',
            label: 'Fast mode',
            kind: { type: 'boolean', currentValue: values.fastMode === true }
          } satisfies SessionOptionDescriptor
        ]
      : [])
  ]
}

const listed = (
  id: string,
  label: string,
  efforts: AgentSessionModelOption['efforts'],
  extra: Partial<AgentSessionModelOption> = {}
): AgentSessionModelOption => ({
  id,
  label,
  isDefault: false,
  efforts,
  ...(efforts.length > 0 ? { defaultEffort: 'medium' } : {}),
  ...extra
})

function entry(
  agent: AgentPickerEntry['agent'],
  label: string,
  models: AgentSessionModelOption[] | null
): AgentPickerEntry {
  return {
    agent,
    label,
    rows: [],
    surfaces: ['chat'],
    defaultSurface: 'chat',
    terminal: {},
    structured: models?.length ? { model: models[0].id } : {},
    catalog: models ? { origin: 'probe', fetchedAt: 1, models } : { origin: 'unknown' },
    catalogRead: models ? 'settled' : 'pending'
  }
}

const FAST_TIER = [{ value: 'fast', label: 'Fast' }]
const ENTRIES: AgentPickerEntry[] = [
  // The chat runs this one, so its models come from the live session.
  entry('claude', 'Claude', []),
  entry(
    'codex',
    'Codex',
    ['GPT-6.2-Sol', 'GPT-6.1-Sol', 'GPT-6.1-Terra', 'GPT-6-Sol', 'GPT-6-Luna', 'GPT-5.6-Sol'].map(
      (label, index) =>
        listed(label.toLowerCase(), label, SEVEN, {
          isDefault: index === 0,
          serviceTiers: FAST_TIER
        })
    )
  ),
  entry('antigravity', 'Antigravity', [
    listed('gemini-4-carbon', 'Gemini 4 Carbon', [], { isDefault: true }),
    listed('gemini-4-neon', 'Gemini 4 Neon', [])
  ]),
  // Its list never arrives, so its pane holds the loading state.
  entry('opencode', 'OpenCode', null)
]

/** The same agents, where a Codex model runs at more than one speed besides Standard. */
const SPEED_ENTRIES: AgentPickerEntry[] = ENTRIES.map((shown) =>
  shown.agent === 'codex' && shown.catalog.origin !== 'unknown'
    ? {
        ...shown,
        catalog: {
          ...shown.catalog,
          models: shown.catalog.models.map((model) => ({
            ...model,
            serviceTiers: [...FAST_TIER, { value: 'flex', label: 'Flex' }]
          }))
        }
      }
    : shown
)

const thinking = (on: boolean): SessionOptionDescriptor => ({
  ...base,
  id: 'thinking',
  label: 'Thinking',
  kind: { type: 'boolean', currentValue: on }
})

const OLDER_MODELS = ['Sonnet 4.6', 'Sonnet 4.5', 'Sonnet 4', 'Haiku 4'].map((label) => ({
  value: label.toLowerCase(),
  label
}))

/** A long list with an option row, and a Fast whose state its agent never reports. */
const withExtras = (values: Record<string, SessionOptionValue>): SessionOptionDescriptor[] => [
  ...liveSnapshot(values).map((option): SessionOptionDescriptor => {
    if (option.id === 'fastMode') {
      return { ...option, valueSource: 'unknown', action: { type: 'toggle-command' } }
    }
    return option.id === 'model' && option.kind.type === 'select'
      ? {
          ...option,
          kind: { ...option.kind, choices: [...option.kind.choices, ...OLDER_MODELS] }
        }
      : option
  }),
  thinking(values.thinking === true)
]

function PickerStates({
  extras = false,
  entries = ENTRIES
}: {
  extras?: boolean
  entries?: AgentPickerEntry[]
}): React.JSX.Element {
  const describe = extras ? withExtras : liveSnapshot
  const [invoked, setInvoked] = useState<string | null>(null)
  const [values, setValues] = useState<Record<string, SessionOptionValue>>({
    model: 'sonnet-5-6',
    effort: 'high',
    fastMode: false
  })
  const [pending, setPending] = useState<AgentSessionPendingProviderSwitchSummary | null>(null)
  const snapshot = useMemo(() => describe(values), [describe, values])
  const surface: SessionOptionsSurface = {
    getSnapshot: () => snapshot,
    previewSnapshot: (staged) => describe({ ...values, ...staged }),
    subscribe: () => () => {},
    setOption: async (id, value) => {
      setValues((current) => ({ ...current, [id]: value }))
      return { snapshot }
    },
    invokeAction: async (id) => {
      setInvoked(id)
      return { snapshot }
    }
  }
  return (
    <div
      data-invoked={invoked ?? undefined}
      className="native-chat-appearance flex h-[620px] flex-col justify-end bg-chat-pane p-4"
    >
      <div className="flex items-center justify-end rounded-xl border border-chat-composer-border bg-chat-composer-surface px-2.5 py-2 shadow-xs">
        <NativeChatSessionOptionPickers
          surface={surface}
          snapshot={snapshot}
          isWorking={false}
          defaultOpen
          harnessSwitch={{
            activeAgent: 'claude',
            selectedAgent: pending?.agent ?? 'claude',
            pendingSwitch: pending,
            switching: false,
            idleOnly: true,
            stagesWhenBusy: true,
            entries,
            switchTo: async (agent, options) => {
              setPending(
                agent === 'claude'
                  ? null
                  : { agent, ...(options?.model ? { model: options.model } : {}) }
              )
              return true
            }
          }}
        />
      </div>
    </div>
  )
}

export const everyState = defineFixture({ width: 640, render: () => <PickerStates /> })
export const optionRowAndFastCommand = defineFixture({
  width: 640,
  render: () => <PickerStates extras />
})
export const speedMenu = defineFixture({
  width: 640,
  render: () => <PickerStates entries={SPEED_ENTRIES} />
})
