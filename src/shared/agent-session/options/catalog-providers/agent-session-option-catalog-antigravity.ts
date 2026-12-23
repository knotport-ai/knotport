import { agentChoiceCliApply } from '../../../agent-launch/choices/agent-choice-cli-apply'
import type {
  AgentSessionOptionCatalog,
  CatalogModel,
  CatalogOption
} from './agent-session-option-catalog-types'

/** agy lists each level of a model family as "<family>-<level>" or "<family>:<level>". */
export const ANTIGRAVITY_EFFORT_LEVELS = [
  'none',
  'minimal',
  'low',
  'medium',
  'high',
  'xhigh',
  'max'
] as const

export type AntigravityEffortLevel = (typeof ANTIGRAVITY_EFFORT_LEVELS)[number]

export const ANTIGRAVITY_LEVEL_SUFFIX = new RegExp(
  `^(.+)[-:](${ANTIGRAVITY_EFFORT_LEVELS.join('|')})$`
)

export function parseAntigravityLevelModelId(
  modelId: string
): { family: string; separator: '-' | ':'; level: AntigravityEffortLevel } | null {
  const match = ANTIGRAVITY_LEVEL_SUFFIX.exec(modelId)
  if (!match) {
    return null
  }
  const family = match[1]
  const separator = modelId[family.length] === ':' ? ':' : '-'
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: regex only matches ANTIGRAVITY_EFFORT_LEVELS.
  return { family, separator, level: match[2] as AntigravityEffortLevel }
}

/** agy's TUI runs its default model for a leveled id that conflicts with --effort (#39556).
 *  A gateway's `:<level>` id is the model itself, and its family may not be one. */
export function composeAntigravityLaunchModel(modelId: string, effort: unknown): string {
  const parsed = parseAntigravityLevelModelId(modelId)
  return typeof effort === 'string' && parsed?.separator === '-' && parsed.level !== effort
    ? parsed.family
    : modelId
}

/** agy parses Go flags, where single- and double-dash spellings are the same flag. */
export const ANTIGRAVITY_MODEL_FLAGS = ['--model', '-model'] as const
export const ANTIGRAVITY_EFFORT_FLAGS = ['--effort', '-effort'] as const

const STANDARD_EFFORTS = [
  { value: 'low', label: 'Low' },
  { value: 'medium', label: 'Medium' },
  { value: 'high', label: 'High' }
]

const ANTIGRAVITY_EFFORT = {
  id: 'effort',
  label: 'Reasoning effort',
  category: 'thought_level',
  kind: {
    type: 'select',
    choices: STANDARD_EFFORTS,
    defaultValue: 'high'
  },
  apply: {
    ...agentChoiceCliApply(
      'antigravity',
      [
        {
          kind: 'value',
          names: ANTIGRAVITY_EFFORT_FLAGS,
          lift: 'separate-and-long-equals'
        }
      ],
      '--effort'
    ),
    midSession: { kind: 'command', build: (value) => `/effort ${String(value)}` }
  }
} satisfies CatalogOption

function antigravityFallbackModel(
  id: string,
  label: string,
  defaultValue: AntigravityEffortLevel
): CatalogModel {
  return {
    id,
    label,
    options: [
      {
        ...ANTIGRAVITY_EFFORT,
        kind: {
          type: 'select',
          choices: [...STANDARD_EFFORTS, { value: 'xhigh', label: 'Extra high' }],
          defaultValue
        }
      }
    ]
  }
}

export const ANTIGRAVITY_SESSION_OPTION_CATALOG: AgentSessionOptionCatalog = {
  supportsWorkerLaunchPreferences: true,
  modelsArePartial: true,
  // Only models available on every Google plan belong in the fallback. Discovery supplies the
  // account's current choices, including paid, Enterprise, and custom gateway models.
  models: [
    antigravityFallbackModel('gemini-helium', 'Gemini Helium', 'high'),
    antigravityFallbackModel('gemini-4-hydrogen', 'Gemini Hydrogen', 'medium')
  ],
  modelApply: {
    ...agentChoiceCliApply(
      'antigravity',
      [
        {
          kind: 'value',
          names: ANTIGRAVITY_MODEL_FLAGS,
          lift: 'separate-and-long-equals'
        }
      ],
      '--model'
    ),
    midSession: { kind: 'agent-picker', command: '/model' }
  },
  unknownModelOptions: [ANTIGRAVITY_EFFORT],
  composeModelValue: (modelId, values) => composeAntigravityLaunchModel(modelId, values.effort)
}
