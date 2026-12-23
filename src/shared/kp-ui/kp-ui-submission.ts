// What a reader decided in a block, as the message that tells the Bot. It is a message and nothing
// more: a tool the Bot then runs still asks for its own approval.
import { KP_UI_LIMITS } from './kp-ui-limits'
import {
  isKpUiList,
  isKpUiLiteral,
  isKpUiRecord,
  type KpUiLiteral,
  type KpUiValue
} from './expression/kp-ui-expression'
import { normalizeKpUiAction } from './document/kp-ui-props'

type KpUiSubmittedValue = KpUiLiteral | readonly KpUiLiteral[]
export type KpUiSubmission = {
  readonly type: 'kp-ui.submit'
  readonly v: 1
  readonly action: string
  /** The button's words when it was pressed. */
  readonly label: string
  /** Which block of the message it came from, such as `b0`. */
  readonly block: string
  readonly values: Readonly<Record<string, KpUiSubmittedValue>>
}

const TAG = 'kp-ui-submit'
const LABEL_CHARS = 80
const MESSAGE = new RegExp(`^<${TAG}((?: [a-z]+="[^"<>]*")+)>(\\{[^<]*\\})</${TAG}>$`)

function submittedValue(value: KpUiValue): KpUiSubmittedValue | undefined {
  if (isKpUiLiteral(value)) {
    return value
  }
  return isKpUiList(value) ? value.filter(isKpUiLiteral) : undefined
}

/** Null when the values are more than a message should carry. */
export function createKpUiSubmission({
  action,
  label,
  block,
  send
}: {
  action: string
  label: string
  block: string
  /** The button's `send`, already worked out. Only what it names leaves the reader's device. */
  send: KpUiValue
}): KpUiSubmission | null {
  const entries = isKpUiRecord(send) ? Object.entries(send) : []
  const values = Object.fromEntries(
    entries.flatMap(([name, value]) => {
      const kept = submittedValue(value)
      return kept === undefined ? [] : [[name, kept]]
    })
  )
  return JSON.stringify(values).length > KP_UI_LIMITS.submissionChars
    ? null
    : { type: 'kp-ui.submit', v: 1, action, label: label.slice(0, LABEL_CHARS), block, values }
}

const ENTITIES: readonly (readonly [string, string])[] = [
  ['&', '&amp;'],
  ['"', '&quot;'],
  ['<', '&lt;'],
  ['>', '&gt;']
]

function unescape(value: string): string {
  return ENTITIES.toReversed().reduce(
    (text, [char, entity]) => text.replaceAll(entity, char),
    value
  )
}

/** One line any model can read. No value can close the tag or start another. */
export function printKpUiSubmission({ action, label, block, values }: KpUiSubmission): string {
  const escaped = ENTITIES.reduce((text, [char, entity]) => text.replaceAll(char, entity), label)
  const json = JSON.stringify(values).replaceAll('<', '\\u003c').replaceAll('>', '\\u003e')
  return `<${TAG} action="${action}" label="${escaped}" block="${block}">${json}</${TAG}>`
}

function parseValues(json: string): KpUiSubmission['values'] | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(json)
  } catch {
    return null
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return null
  }
  const values: [string, KpUiSubmittedValue][] = []
  for (const [name, value] of Object.entries(parsed)) {
    if (isKpUiLiteral(value)) {
      values.push([name, value])
    } else if (Array.isArray(value) && value.every(isKpUiLiteral)) {
      values.push([name, value])
    } else {
      return null
    }
  }
  return Object.fromEntries(values)
}

/** The submission a message is, or null when it is anything else. */
export function parseKpUiSubmission(message: string): KpUiSubmission | null {
  const [, source, json] = MESSAGE.exec(message.trim()) ?? []
  if (source === undefined || json === undefined) {
    return null
  }
  const attributes = new Map(
    [...source.matchAll(/([a-z]+)="([^"]*)"/g)].map(([, name = '', value = '']) => [
      name,
      unescape(value)
    ])
  )
  const action = attributes.get('action') ?? ''
  const values = parseValues(json)
  return values && normalizeKpUiAction(action) === action
    ? {
        type: 'kp-ui.submit',
        v: 1,
        action,
        label: attributes.get('label') || action,
        block: attributes.get('block') ?? '',
        values
      }
    : null
}

/** A submission's label, even from a preview that cut the message short; null for other text. */
export function kpUiSubmissionLabel(message: string): string | null {
  const [, label] =
    new RegExp(`^<${TAG} action="[a-z0-9_]+" label="([^"]*)`).exec(message.trim()) ?? []
  return label ? unescape(label) : null
}
