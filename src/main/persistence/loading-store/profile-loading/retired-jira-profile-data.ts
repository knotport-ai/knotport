// Jira left core; this strips what the last Jira build saved in a profile and keeps each linked issue as a link in the workspace notes.

type JsonRecord = Record<string, unknown>

const RETIRED_SETTINGS_KEYS = ['jiraIssueKeyCasing', 'visibleTaskProvidersDefaultedForJira']
const RETIRED_UI_KEYS = [
  'jiraQuickFilterState',
  'jiraSavedFilterState',
  '_jiraIssueWorktreeCardPropertyDefaulted'
]
const RETIRED_TASK_RESUME_KEYS = ['jiraPreset', 'jiraQuery']

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function nonEmpty(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

function isJira(value: unknown): value is JsonRecord {
  return isRecord(value) && value.provider === 'jira'
}

function deleteKeys(record: JsonRecord, keys: readonly string[]): boolean {
  let changed = false
  for (const key of keys) {
    if (Object.hasOwn(record, key)) {
      delete record[key]
      changed = true
    }
  }
  return changed
}

function withoutValue(record: JsonRecord, key: string, value: string): boolean {
  const list = record[key]
  if (!Array.isArray(list) || !list.includes(value)) {
    return false
  }
  record[key] = list.filter((entry) => entry !== value)
  return true
}

function escapeLinkText(text: string): string {
  return text.replace(/[\\[\]]/gu, (character) => `\\${character}`)
}

function webUrl(value: unknown): string | null {
  const text = nonEmpty(value)
  if (!text) {
    return null
  }
  try {
    const url = new URL(text)
    return url.protocol === 'https:' || url.protocol === 'http:'
      ? url.href.replace(/\(/gu, '%28').replace(/\)/gu, '%29')
      : null
  } catch {
    return null
  }
}

/** One markdown line per issue, so the notes keep a working link after the attachment is gone. */
function jiraIssueNoteLine(item: JsonRecord): string | null {
  const key = nonEmpty(item.jiraIdentifier) ?? nonEmpty(item.identifier)
  const label = [key, nonEmpty(item.title)].filter(Boolean).join(' ')
  const url = webUrl(item.url)
  if (!label && !url) {
    return null
  }
  const text = escapeLinkText(label || (url ?? ''))
  return url ? `Jira issue: [${text}](${url})` : `Jira issue: ${text}`
}

/** Moves Jira links from a workspace's attachments into its notes; true when anything changed. */
function retireWorkspaceJiraLinks(workspace: JsonRecord): boolean {
  const linkedItems = Array.isArray(workspace.linkedItems) ? workspace.linkedItems : []
  const jiraItems = [
    ...linkedItems.filter(isJira),
    ...(isJira(workspace.linkedWorkItem) ? [workspace.linkedWorkItem] : [])
  ]
  let changed = false
  if (jiraItems.length > 0) {
    const comment = typeof workspace.comment === 'string' ? workspace.comment : ''
    const lines = [...new Set(jiraItems.map(jiraIssueNoteLine))].filter(
      (line): line is string => line !== null && !comment.includes(line)
    )
    if (lines.length > 0) {
      workspace.comment = [comment.trimEnd(), lines.join('\n')].filter(Boolean).join('\n\n')
    }
    changed = true
  }
  if (linkedItems.some(isJira)) {
    workspace.linkedItems = linkedItems.filter((item) => !isJira(item))
  }
  if (isJira(workspace.linkedWorkItem)) {
    workspace.linkedWorkItem = null
  }
  if (isJira(workspace.linkedTaskSourceContext)) {
    workspace.linkedTaskSourceContext = null
    changed = true
  }
  return changed
}

function retireSettings(settings: unknown): boolean {
  if (!isRecord(settings)) {
    return false
  }
  let changed = deleteKeys(settings, RETIRED_SETTINGS_KEYS)
  changed = withoutValue(settings, 'visibleTaskProviders', 'jira') || changed
  if (settings.defaultTaskSource === 'jira') {
    // The loader then falls back to GitHub, or the first visible provider.
    delete settings.defaultTaskSource
    changed = true
  }
  return changed
}

function retireUi(ui: unknown): boolean {
  if (!isRecord(ui)) {
    return false
  }
  let changed = deleteKeys(ui, RETIRED_UI_KEYS)
  changed = withoutValue(ui, 'worktreeCardProperties', 'jira-issue') || changed
  if (isRecord(ui.taskResumeState)) {
    changed = deleteKeys(ui.taskResumeState, RETIRED_TASK_RESUME_KEYS) || changed
  }
  return changed
}

function records(value: unknown): JsonRecord[] {
  if (Array.isArray(value)) {
    return value.filter(isRecord)
  }
  return isRecord(value) ? Object.values(value).filter(isRecord) : []
}

/** Removes Jira settings, filters, defaults and links from a saved profile; true when it changed. */
export function retireJiraProfileData(profile: unknown): boolean {
  if (!isRecord(profile)) {
    return false
  }
  let changed = retireSettings(profile.settings)
  changed = retireUi(profile.ui) || changed
  for (const repo of records(profile.repos)) {
    changed = deleteKeys(repo, ['defaultJiraProject']) || changed
  }
  for (const workspace of [
    ...records(profile.worktreeMeta),
    ...records(profile.worktreeMetaByIdentity),
    ...records(profile.folderWorkspaces)
  ]) {
    changed = retireWorkspaceJiraLinks(workspace) || changed
  }
  for (const automation of records(profile.automations)) {
    if (isJira(automation.sourceContext)) {
      automation.sourceContext = null
      changed = true
    }
  }
  return changed
}
