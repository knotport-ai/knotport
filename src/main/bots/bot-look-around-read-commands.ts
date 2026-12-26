/** Read-only commands, by program then subcommand words; the subcommand must come first. */
export const READ_COMMANDS: Record<string, readonly (readonly string[])[]> = {
  knotport: [
    ['slack', 'find'],
    ['slack', 'read'],
    ['slack', 'check'],
    ['bot', 'connectors'],
    ['bot', 'list'],
    ['bot', 'chats'],
    ['bot', 'item', 'list'],
    ['bot', 'item', 'show'],
    ['bot', 'work', 'list'],
    ['linear', 'issue'],
    ['linear', 'search'],
    ['linear', 'list-issues'],
    ['bot', 'suggest'],
    ['bot', 'goal', 'list'],
    ['bot', 'goal', 'show'],
    ['bot', 'goal', 'suggest'],
    ['bot', 'finding', 'record'],
    ['bot', 'finding', 'link'],
    ['bot', 'finding', 'list'],
    ['bot', 'proposal', 'draft'],
    ['automations', 'list'],
    ['automations', 'show'],
    ['repo', 'list'],
    ['repo', 'status'],
    ['repo', 'memory'],
    ['worktree', 'ps'],
    ['worktree', 'list']
  ],
  gh: [
    ['pr', 'view'],
    ['pr', 'list'],
    ['pr', 'checks'],
    ['pr', 'diff'],
    ['issue', 'view'],
    ['issue', 'list'],
    ['run', 'view'],
    ['run', 'list']
  ],
  git: [['log'], ['show'], ['diff'], ['status'], ['branch'], ['rev-parse'], ['ls-files']]
}
