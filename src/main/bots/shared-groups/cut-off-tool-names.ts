// The exact tools a turn whose tools are cut off keeps or loses: commerce turns, and every member's turn
// under Nightly hardening.

export const UCP_READONLY_ALLOWED_TOOLS = ['ucp_catalog_query'] as const

export const UCP_SCOPED_ALLOWED_TOOLS = [
  'ucp_catalog_query',
  'ucp_quote_create',
  'ucp_checkout_reserve',
  'ucp_checkout_request_approval',
  'ucp_checkout_complete_mock'
] as const

export const NON_OWNER_DISALLOWED_TOOLS = [
  'bash',
  'shell',
  'exec',
  'terminal',
  'run_command',
  'read',
  'read_file',
  'view_file',
  'write',
  'write_file',
  'edit',
  'edit_file',
  'delete_file',
  'glob',
  'grep',
  'grep_search',
  'find_by_name',
  'ls',
  'list_dir',
  'mcp',
  'extension_hooks',
  'dispatch_local_worker'
] as const

const DISALLOWED_SET: ReadonlySet<string> = new Set(NON_OWNER_DISALLOWED_TOOLS)
const DISALLOWED_PATTERN =
  /^(?:mcp__.*|.*(?:bash|shell|exec|terminal|read_?file|write_?file|edit_?file|delete_?file|filesystem|local_?fs|extension_?hook|worker_?start|dispatch).*)$/i

/** Whether a normalized tool name reaches this computer. */
export function isDisallowedLocalTool(name: string): boolean {
  return DISALLOWED_SET.has(name) || DISALLOWED_PATTERN.test(name)
}
