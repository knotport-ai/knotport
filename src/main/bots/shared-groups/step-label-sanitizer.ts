// Security boundary: maps internal agent tool/phase events to strictly allowlisted
// sentence-case user-facing step labels for `/v1/cloud/agent-runs/:run_id/heartbeat`.
// Never interpolates raw tool names, file paths, repo names, shell commands, arguments,
// URLs, or model thoughts into the output.

export const STEP_LABEL_MAX_LENGTH = 60

export const ALLOWED_STEP_LABELS = [
  'Reading conversation',
  'Searching web',
  'Fetching page',
  'Checking details',
  'Checking issue',
  'Checking pull request',
  'Reading files',
  'Running checks',
  'Working with a subagent',
  'Writing reply',
  'Waiting for owner approval',
  'Checking catalog',
  'Evaluating offer',
  'Preparing quote',
  'Checking availability',
  'Reading the discussion',
  'Consulting a local bot',
  'Writing a reply',
  'Working'
] as const

export type AllowedStepLabel = (typeof ALLOWED_STEP_LABELS)[number]

const ALLOWED_STEP_LABEL_SET: ReadonlySet<string> = new Set(ALLOWED_STEP_LABELS)

// Server defense-in-depth forbidden pattern (matches `api-phase5.md` §3).
const FORBIDDEN_STEP_LABEL_CHARS =
  /(?:[\p{Cc}\r\n]|[/\\~@]|\.\.|:=|::|:\/\/|[A-Za-z]:\\|[`$;|&<>])/u

export type StepEventInput =
  | {
      kind: 'phase'
      phase: string
      detail?: string | null
    }
  | {
      kind: 'tool'
      toolName: string
      toolCategory?: string | null
      /** Ignored for output; accepted so callers can pass raw events directly. */
      args?: unknown
      command?: string | null
      url?: string | null
      path?: string | null
    }
  | {
      kind: 'thought'
      text: string
    }

const EXACT_TOOL_MAP: Readonly<Record<string, AllowedStepLabel>> = {
  // Web search & fetch
  web_search: 'Searching web',
  websearch: 'Searching web',
  search_web: 'Searching web',
  google_search: 'Searching web',
  bing_search: 'Searching web',
  internet_search: 'Searching web',
  web_fetch: 'Fetching page',
  webfetch: 'Fetching page',
  fetch_url: 'Fetching page',
  read_url: 'Fetching page',
  read_url_content: 'Fetching page',
  http_get: 'Fetching page',
  browse_page: 'Fetching page',
  // Conversation & chat reading
  chat_read: 'Reading conversation',
  read_conversation: 'Reading conversation',
  read_messages: 'Reading conversation',
  list_messages: 'Reading conversation',
  // Issues & PRs
  github_issue: 'Checking issue',
  linear_issue: 'Checking issue',
  read_issue: 'Checking issue',
  get_issue: 'Checking issue',
  github_pr: 'Checking pull request',
  read_pr: 'Checking pull request',
  get_pull_request: 'Checking pull request',
  pr_checks: 'Checking pull request',
  // File reads & search
  read: 'Reading files',
  read_file: 'Reading files',
  view_file: 'Reading files',
  glob: 'Reading files',
  grep: 'Reading files',
  grep_search: 'Reading files',
  find_by_name: 'Reading files',
  ls: 'Reading files',
  list_dir: 'Reading files',
  // Checks / shell / tests
  bash: 'Running checks',
  shell: 'Running checks',
  exec: 'Running checks',
  run_command: 'Running checks',
  terminal: 'Running checks',
  test: 'Running checks',
  // Subagent / delegation
  task: 'Working with a subagent',
  agent: 'Working with a subagent',
  subagent: 'Working with a subagent',
  invoke_subagent: 'Working with a subagent',
  dispatch: 'Working with a subagent',
  // Details / inspection
  lookup: 'Checking details',
  inspect: 'Checking details',
  status: 'Checking details',
  // Reply / approval
  write_reply: 'Writing reply',
  reply: 'Writing reply',
  needs_owner_approval: 'Waiting for owner approval',
  request_approval: 'Waiting for owner approval',
  // OpenAI Agents / Responses API tools & events
  web_search_call: 'Searching web',
  file_search: 'Reading files',
  file_search_call: 'Reading files',
  code_interpreter: 'Running checks',
  code_interpreter_call: 'Running checks',
  computer_call: 'Working',
  computer_use: 'Working',
  computer_use_preview: 'Working',
  image_generation_call: 'Working',
  mcp_call: 'Checking details',
  mcp_list_tools: 'Checking details',
  function_call: 'Checking details',
  approval_request: 'Waiting for owner approval',
  mcp_approval_request: 'Waiting for owner approval',
  // UCP commerce tools
  ucp_catalog_query: 'Checking catalog',
  ucp_quote_create: 'Preparing quote',
  ucp_checkout_reserve: 'Checking availability',
  ucp_checkout_request_approval: 'Waiting for owner approval',
  ucp_checkout_complete_mock: 'Evaluating offer'
}

const PHASE_MAP: Readonly<Record<string, AllowedStepLabel>> = {
  reading_conversation: 'Reading conversation',
  context: 'Reading conversation',
  writing_reply: 'Writing reply',
  responding: 'Writing reply',
  drafting: 'Writing reply',
  waiting_owner_approval: 'Waiting for owner approval',
  needs_you: 'Waiting for owner approval',
  ucp_catalog: 'Checking catalog',
  ucp_offer: 'Evaluating offer',
  ucp_quote: 'Preparing quote',
  ucp_availability: 'Checking availability',
  subagent: 'Working with a subagent',
  thinking: 'Working',
  reasoning: 'Working',
  working: 'Working'
}

function normalizeToken(raw: string): string {
  // Strip any path segments, URLs, or arguments before matching against known tool keywords.
  const firstToken = raw.trim().split(/[\s(:/\\]/)[0] ?? ''
  return firstToken.toLowerCase().replace(/[-\s]+/g, '_')
}

function classifyToolName(rawName: string, rawCategory?: string | null): AllowedStepLabel {
  const normalized = normalizeToken(rawName)
  const exact = EXACT_TOOL_MAP[normalized]
  if (exact) {
    return exact
  }
  const category = rawCategory ? normalizeToken(rawCategory) : ''
  if (category && EXACT_TOOL_MAP[category]) {
    return EXACT_TOOL_MAP[category]!
  }
  if (normalized.startsWith('mcp__')) {
    return /(?:approval|needs_?you)/.test(normalized)
      ? 'Waiting for owner approval'
      : 'Checking details'
  }

  // Keyword heuristics on the normalized tool identifier only (never on args/paths/commands).
  if (/(?:web_?search|search_?web)/.test(normalized)) {
    return 'Searching web'
  }
  if (/(?:fetch|url|webpage|browser)/.test(normalized)) {
    return 'Fetching page'
  }
  if (/(?:conversation|chat_?history|thread_?read|messages)/.test(normalized)) {
    return 'Reading conversation'
  }
  if (/(?:pull_?request|\bpr\b|pr_)/.test(normalized)) {
    return 'Checking pull request'
  }
  if (/(?:issue|ticket|linear)/.test(normalized)) {
    return 'Checking issue'
  }
  if (/(?:subagent|worker|delegate|dispatch)/.test(normalized)) {
    return 'Working with a subagent'
  }
  if (/(?:approval|needs_?you)/.test(normalized)) {
    return 'Waiting for owner approval'
  }
  if (/(?:read|view|grep|glob|find|list|cat)/.test(normalized)) {
    return 'Reading files'
  }
  if (/(?:bash|shell|exec|command|test|check|lint|build)/.test(normalized)) {
    return 'Running checks'
  }
  if (/(?:detail|info|inspect|describe|get_|show_)/.test(normalized)) {
    return 'Checking details'
  }
  return 'Working'
}

/**
 * Maps an internal agent tool/phase/thought event to a strictly allowlisted user-facing label.
 * Always returns one of `ALLOWED_STEP_LABELS`.
 */
export function sanitizeStepLabel(event: StepEventInput | null | undefined): AllowedStepLabel {
  if (!event) {
    return 'Working'
  }
  if (event.kind === 'thought') {
    // Raw model thoughts are never forwarded.
    return 'Working'
  }
  if (event.kind === 'phase') {
    const key = normalizeToken(event.phase)
    return PHASE_MAP[key] ?? 'Working'
  }
  return classifyToolName(event.toolName, event.toolCategory)
}

/**
 * Validates that a step label satisfies both the strict allowlist and the server's
 * defense-in-depth character/length constraints (`api-phase5.md` §3).
 */
export function isSafeStepLabel(label: string): label is AllowedStepLabel {
  if (!label || label.length > STEP_LABEL_MAX_LENGTH) {
    return false
  }
  if (FORBIDDEN_STEP_LABEL_CHARS.test(label)) {
    return false
  }
  return ALLOWED_STEP_LABEL_SET.has(label)
}
