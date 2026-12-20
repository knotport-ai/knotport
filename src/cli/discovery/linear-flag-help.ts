// Linear commands' own flag help; flags every linear command shares live in GROUP_SCOPED_FLAG_HELP.
export const LINEAR_COMMAND_FLAG_HELP: Readonly<Record<string, Readonly<Record<string, string>>>> =
  {
    'linear issue': { id: '--id <id>             Linear issue key, id, or URL' },
    'linear comment edit': { id: '--id <commentId>      Linear comment id (a UUID)' },
    'linear comment delete': { id: '--id <commentId>      Linear comment id (a UUID)' },
    'linear comment add': { 'reply-to': '--reply-to <id>       Comment id to reply to' },
    'linear search': {
      query: '--query <text>        Text to search across Linear issues',
      workspace: '--workspace <id|all>  Connected Linear workspace id, or all'
    },
    'linear list-issues': {
      cursor:
        '--cursor <cursor>      Opaque cursor from a previous list-issues page; issued cursors bind the workspace, raw Linear cursors need --workspace',
      priority: '--priority <0-4>       0=none, 1=urgent, 2=high, 3=medium, 4=low',
      limit: '--limit <n>            Max issues to return; omit to return every match',
      workspace: '--workspace <id|all>  Connected Linear workspace id, or all'
    },
    'linear attach': {
      url: '--url <url>           Absolute http(s) link to attach',
      title: '--title <text>        Attachment title'
    },
    'linear create': {
      title: '--title <text>        New Linear issue title',
      team: '--team <key>          Linear team key',
      parent: '--parent <id>         Parent Linear issue key, id, or URL',
      'parent-current': '--parent-current      Use the current linked issue as parent'
    }
  }
