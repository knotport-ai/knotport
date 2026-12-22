// The one line an approval card opens with: what a connector write does, in the owner's words, from
// the params its method takes. A method without one here falls back to its own name.

type Params = Readonly<Record<string, unknown>>

const TEXT_MAX = 80

function text(value: unknown): string | null {
  if (typeof value === 'number') {
    return String(value)
  }
  if (typeof value !== 'string') {
    return null
  }
  const line = value.replace(/\s+/g, ' ').trim()
  return line.length > TEXT_MAX ? `${line.slice(0, TEXT_MAX - 1)}…` : line || null
}

function people(value: unknown): string | null {
  const names = Array.isArray(value) ? value.flatMap((entry) => text(entry) ?? []) : []
  return names.length > 2 ? `${names[0]} and ${names.length - 1} more` : names.join(' and ') || null
}

const quoted = (value: unknown): string => {
  const said = text(value)
  return said ? ` "${said}"` : ''
}

const after = (word: string, value: string | null): string => (value ? ` ${word} ${value}` : '')

function count(value: unknown, one: string): string {
  const total = Array.isArray(value) ? value.length : 0
  return `${total} ${one}${total === 1 ? '' : 's'}`
}

/** A pull request or issue as people write it: `owner/repo#12`. */
function numbered({ repo, number, prNumber }: Params): string {
  const at = text(number) ?? text(prNumber)
  return `${text(repo) ?? 'GitHub'}${at ? `#${at}` : ''}`
}

const WRITE_SUMMARIES: Readonly<Record<string, (params: Params) => string>> = {
  'google.gmail.draft': (p) => `Save a draft${quoted(p.subject)}${after('to', people(p.to))}`,
  'google.gmail.send': (p) => `Send the Gmail draft${after('with id', text(p.ref))}`,
  'google.gmail.sendMessage': (p) =>
    `Send an email${quoted(p.subject)}${after('to', people(p.to))}`,
  'google.gmail.modify': (p) => `Change labels on ${count(p.refs, 'Gmail message')}`,
  'google.calendar.create': (p) =>
    `Create the event${quoted(p.title)}${after('at', text(p.start))}${after('with', people(p.with))}`,
  'google.calendar.update': (p) =>
    `Change the event${quoted(p.title)}${after('to', text(p.start))}`,
  'google.calendar.delete': () => 'Delete a calendar event',
  'google.calendar.respond': (p) => `Answer an invitation${after('with', text(p.answer))}`,
  'google.drive.upload': (p) => `Upload${quoted(p.name)} to Google Drive`,
  'google.drive.mkdir': (p) => `Make the Drive folder${quoted(p.name)}`,
  'google.drive.move': () => 'Move a Drive file',
  'google.drive.share': (p) =>
    `Share a Drive file${after('with', people(p.with))}${after('as', text(p.role))}`,
  'google.docs.create': (p) => `Create the doc${quoted(p.title)}`,
  'google.docs.append': () => 'Add text to a Google Doc',
  'google.docs.replace': (p) => `Replace ${count(p.pairs, 'passage')} in a Google Doc`,
  'google.docs.comment': (p) => `Comment on a Google Doc:${quoted(p.text)}`,
  'google.sheets.create': (p) => `Create the sheet${quoted(p.title)}`,
  'google.sheets.write': (p) => `Write cells${after('in', text(p.range))} of a Google Sheet`,
  'google.sheets.append': (p) => `Add ${count(p.values, 'row')} to a Google Sheet`,
  'google.sheets.upsert': (p) => `Add or update ${count(p.values, 'row')} in a Google Sheet`,
  'github.createIssue': (p) => `Open the issue${quoted(p.title)} in ${numbered(p)}`,
  'github.updateIssue': (p) => `Change issue ${numbered(p)}`,
  'github.addIssueComment': (p) => `Comment on ${numbered(p)}:${quoted(p.body)}`,
  'github.updatePRTitle': (p) => `Rename pull request ${numbered(p)}`,
  'github.updatePR': (p) => `Change pull request ${numbered(p)}`,
  'github.updatePRState': (p) => `Change the state of pull request ${numbered(p)}`,
  'github.mergePR': (p) => `Merge pull request ${numbered(p)}`,
  'github.setPRAutoMerge': (p) => `Change auto-merge on ${numbered(p)}`,
  'github.addPRReviewComment': (p) => `Comment on a line of ${numbered(p)}:${quoted(p.body)}`,
  'github.addPRReviewCommentReply': (p) =>
    `Reply in the review of ${numbered(p)}:${quoted(p.body)}`,
  'github.requestPRReviewers': (p) =>
    `Ask${after('', people(p.reviewers))} to review ${numbered(p)}`.replace('  ', ' '),
  'linear.issueCreate': (p) => `Create the Linear issue${quoted(p.title)}`,
  'linear.createIssue': (p) => `Create the Linear issue${quoted(p.title)}`,
  'linear.saveIssue': (p) =>
    text(p.id) ? `Change Linear issue ${text(p.id)}` : `Create the Linear issue${quoted(p.title)}`,
  'linear.issueAddComment': (p) => `Comment on a Linear issue:${quoted(p.body)}`,
  'linear.addIssueComment': (p) => `Comment on a Linear issue:${quoted(p.body)}`,
  'linear.createProject': (p) => `Create the Linear project${quoted(p.name)}`,
  'artifacts.share': (p) => `Share${quoted(p.title ?? p.fileName)} by link`,
  'artifacts.publish': (p) => `Publish${quoted(p.title ?? p.fileName)}`,
  'ucp.resources.publish': (p) => `Publish${quoted(p.title ?? p.resource_slug)} on the network`
}

export function writeActionSummary(method: string, params: Params): string | null {
  return WRITE_SUMMARIES[method]?.(params) ?? null
}
