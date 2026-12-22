// What an approval card lists under its summary: every argument the write would run with, the ones a
// person decides by first.
import type { WriteApprovalRequest } from './types'

type Translate = (key: string, english: string) => string

export type WriteApprovalDetail = { field: string; label: string; value: string }

const LABELS = {
  to: (t: Translate) => t('connectors.approval.field.to', 'To'),
  cc: (t: Translate) => t('connectors.approval.field.cc', 'Cc'),
  bcc: (t: Translate) => t('connectors.approval.field.bcc', 'Bcc'),
  subject: (t: Translate) => t('connectors.approval.field.subject', 'Subject'),
  title: (t: Translate) => t('connectors.approval.field.title', 'Title'),
  repo: (t: Translate) => t('connectors.approval.field.repo', 'Repository'),
  number: (t: Translate) => t('connectors.approval.field.number', 'Number'),
  prNumber: (t: Translate) => t('connectors.approval.field.number', 'Number'),
  with: (t: Translate) => t('connectors.approval.field.with', 'With'),
  start: (t: Translate) => t('connectors.approval.field.start', 'Starts'),
  end: (t: Translate) => t('connectors.approval.field.end', 'Ends'),
  name: (t: Translate) => t('connectors.approval.field.name', 'Name'),
  body: (t: Translate) => t('connectors.approval.field.message', 'Message'),
  text: (t: Translate) => t('connectors.approval.field.message', 'Message'),
  markdown: (t: Translate) => t('connectors.approval.field.message', 'Message'),
  account: (t: Translate) => t('connectors.approval.field.account', 'Account')
} as const

/** Ids that mean something to a machine only, and the repository a second time. */
const HIDDEN: ReadonlySet<string> = new Set([
  'writeId',
  'postId',
  'sessionId',
  'ownerRepo',
  'prRepo',
  'serverId'
])

/** `parentIssueId` as `Parent issue id`: these are a tool's own argument names, never translated. */
function argumentName(field: string): string {
  const words = field
    .replace(/[_-]+/g, ' ')
    .replace(/([a-z\d])([A-Z])/g, '$1 $2')
    .toLowerCase()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

function shown(value: unknown): string {
  if (typeof value === 'string') {
    return value.trim()
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value)
  }
  if (Array.isArray(value) && value.every((entry) => typeof entry !== 'object')) {
    return value.join(', ')
  }
  return value === null || value === undefined ? '' : JSON.stringify(value)
}

const isEmpty = (value: string): boolean => value === '' || value === '{}' || value === '[]'

export function writeApprovalDetails(
  request: Pick<WriteApprovalRequest, 'replay' | 'payload' | 'accountId'>,
  t: Translate
): WriteApprovalDetail[] {
  const params: Record<string, unknown> = {
    ...(request.replay?.params ?? request.payload),
    // The payload names the repository as owner/name where the params may hold a local checkout.
    ...(typeof request.payload.repo === 'string' ? { repo: request.payload.repo } : {}),
    ...(request.accountId ? { account: request.accountId } : {})
  }
  // A connector post, an Apple change and another MCP server's tool keep what they say one level down.
  const { args, operation, arguments: toolArguments, ...top } = params
  const inner = args ?? operation ?? toolArguments
  const fields: Record<string, unknown> =
    inner !== null && typeof inner === 'object' && !Array.isArray(inner)
      ? { ...top, ...inner }
      : params
  const known = Object.entries(LABELS).flatMap(([field, label]) =>
    field in fields ? [{ field, label: label(t), value: shown(fields[field]) }] : []
  )
  const rest = Object.entries(fields)
    .filter(([field]) => !(field in LABELS) && !HIDDEN.has(field))
    .map(([field, value]) => ({ field, label: argumentName(field), value: shown(value) }))
  return [...known, ...rest].filter((detail) => !isEmpty(detail.value))
}
