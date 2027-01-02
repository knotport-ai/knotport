import { COMPUTER_WAIT_DEFAULT_TIMEOUT_MS } from '../../shared/computer/computer-wait-timeout'
import { LINEAR_COMMAND_FLAG_HELP } from './linear-flag-help'

// File focus differs from terminal create's shared --focus help.
const FILE_OPEN_FOCUS_HELP =
  "--focus                Bring the user to the file (switches Knotport's window to its worktree)"

const AGENT_ID_FLAG_HELP =
  "--id <id>              The agent's knotport_session_id: ID; also accepted positionally"

const SKILLS_FORCE_FLAG_HELP =
  '--force                Replace skipped copies where possible, moving each to ~/.agents/.knotport-skill-backups first.'

// Per-command flag help; a spec's own flagHelp wins, group and shared help fill the rest.
export const COMMAND_SCOPED_FLAG_HELP: Readonly<Record<string, Readonly<Record<string, string>>>> =
  {
    ...LINEAR_COMMAND_FLAG_HELP,
    'terminal close': {
      tab: '--tab                  Close the whole tab and wait for durable persistence'
    },
    'terminal set-pane-title': {
      title: '--title <text>         Custom title for one pane (pass "" to reset)'
    },
    'artifacts list': {
      cursor: '--cursor <cursor>      Opaque cursor returned by a previous artifacts page'
    },
    'orchestration worker-read': {
      cursor: '--cursor <cursor>      Opaque cursor returned by a previous worker-read page'
    },
    'orchestration worker-list': {
      cursor: '--cursor <cursor>      Opaque page cursor copied from nextCursor',
      'terminal-state':
        '--terminal-state <state> Terminal accounting filter: active, reclaimable, retained, release_pending, release_unknown, or released',
      'include-remote': '--include-remote      Include connected-server worker observations'
    },
    'orchestration task-create': {
      'task-title': '--task-title <text>  Concise title for the orchestration task',
      'display-name': '--display-name <text> UI label shown for dispatched worker rows'
    },
    'account add': {
      agent:
        '--agent <id>           Account provider: claude, codex, opencode, or devin (default claude)'
    },
    'agent models': { agent: '--agent <id>           Agent ID from knotport agent installed' },
    'chat rename': {
      session: '--session <id>        Chat session id (defaults to the chat this runs in)',
      name: '--name <text>         New name for the chat'
    },
    'computer hotkey': {
      key: '--key <key-combo>      Modifier chord with one key, e.g. CmdOrCtrl+A'
    },
    'computer press-key': {
      key: '--key <key>            Single key, e.g. Return, Escape, Tab, Left, or PageUp'
    },
    'agent list': {
      state: '--state <state>        Only agents in this state: working, blocked, waiting or done'
    },
    'verify end-state': {
      'task-dir': '--task-dir <path>      KP-Bench task directory, read from the base ref',
      'task-id':
        '--task-id <id>         KP-Bench task id, looked up under benchmarks/kp-bench/tasks',
      'verifier-dir':
        '--verifier-dir <path>  Committed verifier directory at --base (no task.yaml needed)',
      candidate: '--candidate <path>     Candidate tree to grade',
      base: '--base <ref>           Base ref whose verifier grades the candidate (default HEAD)',
      db: '--db <sqlite>          Database the verifier reads; it gets a read-only copy',
      results: '--results <dir>        Directory for the stamped verdict.json',
      'expected-verifier-sha':
        '--expected-verifier-sha <sha> Pin to check besides the task pin (40-hex tree or 64-hex)',
      'repo-root':
        '--repo-root <path>     Grading repository (default: the one containing the cwd)',
      sandbox: '--sandbox auto|none|guard Read-only knotport-guard sandbox (auto: when installed)'
    },
    'agent show': { id: AGENT_ID_FLAG_HELP },
    'agent read': {
      id: AGENT_ID_FLAG_HELP,
      limit: '--limit <n>            Newest entries to return (default 20, at most 100)'
    },
    'agent send': {
      id: AGENT_ID_FLAG_HELP,
      text: '--text <text>          The message to send',
      now: '--now                  Steer the running turn instead of queueing behind it',
      'retry-request':
        '--retry-request <id>   Replay the send with this request ID; never sends twice'
    },
    'agent wait': {
      'request-id': '--request-id <id>      The request ID `knotport agent send` printed',
      timeout: '--timeout <seconds>    How long to wait (default 60, at most 600)'
    },
    'extension reload': {
      'extension-id':
        '--extension-id <id>   Installed unpacked extension ID; also accepted positionally',
      path: '--path <folder>        Source folder of exactly one installed unpacked extension'
    },
    'reference add': {
      url: '--url <url>            Full review or issue URL; use positionals or repeated --url'
    },
    'reference remove': {
      url: '--url <url>            Full review or issue URL; pass all URLs positionally or all as repeated --url',
      key: '--key <key>            Opaque key from reference list; repeat for several'
    },
    'computer get-app-state': {
      'element-index':
        '--element-index <n>   Read only this element and its descendants, including any the window snapshot cut off',
      query:
        '--query <text>        Show only elements whose line contains this text, with their ancestors'
    },
    'computer launch-app': {
      activate: '--activate            Start the app in front; only when the user asked for it'
    },
    'computer wait': {
      text: '--text <text>          Wait until an element line contains this text',
      enabled:
        '--enabled <text>       Wait until elements containing this text exist and none is disabled',
      'window-title':
        "--window-title <text>  Wait until one of the app's windows has this in its title",
      timeout: `--timeout <ms>         How long to wait before failing with wait_timeout (default ${COMPUTER_WAIT_DEFAULT_TIMEOUT_MS})`
    },
    'reference find': {
      query: '--query <url-or-key>   Full URL or native issue key such as STA-1234',
      repo: '--repo <selector>      Filter by workspace repository membership',
      'include-archived': '--include-archived     Include archived workspaces',
      limit: '--limit <n>            Maximum matching workspaces (default 50)'
    },
    'worktree create': {
      'parent-worktree':
        '--parent-worktree <selector> Parent selector such as identity:<identity>, active/current, id:<repo-id>::<path>, branch:<branch>, issue:<number>, path:<path>, folder:<id>, or worktree:<worktreeId>',
      branch: '--branch <name>        Git branch name to use instead of the prefixed default',
      reference: '--reference <url>      Attach an issue or review URL; repeat for several',
      pr: '--pr <number>          Linked GitHub pull request number',
      'gitlab-issue': '--gitlab-issue <number|url> Linked GitLab issue in the source project',
      'gitlab-mr': '--gitlab-mr <number|url> Linked GitLab merge request in the source project'
    },
    'skills get': {
      full: '--full                 Print the full guide with bundled references',
      reference: '--reference <name>     Print one bundled reference by name',
      references: '--references           List the bundled reference names for a topic',
      profile:
        '--profile <profile>    Filter guide sections for frontier-native or guided (default: guided)'
    },
    'plugin create': {
      template: '--template <name>      Template to scaffold from (see Usage)',
      publisher: '--publisher <name>     Repository owner; only for Knotport older than 1.4.246',
      id: '--id <id>              Plugin id (default: the folder name)',
      name: '--name <display name>  Plugin name shown in Knotport'
    },
    'environment update': {
      force:
        '--force                Restart over running terminals instead of deferring the update',
      yes: '--yes                  With --force, accept that uncounted terminals the server runs itself end'
    },
    'environment recover': {
      'accept-changed-state':
        '--accept-changed-state Restore the prelaunch snapshot over state a rejected build changed',
      yes: '--yes                  Confirm discarding what the rejected build changed'
    },
    'environment stop': {
      yes: '--yes                  Confirm stopping the server and unlinking it from this machine'
    },
    'file open': {
      line: '--line <n>             Cursor line (1-based)',
      column: '--column <n>           Cursor column (1-based; requires --line)',
      focus: FILE_OPEN_FOCUS_HELP
    },
    'file diff': {
      focus: FILE_OPEN_FOCUS_HELP
    },
    'file open-changed': {
      focus: FILE_OPEN_FOCUS_HELP
    },
    'repo hide': {
      host: "--host <host>          Which host's copy to hide: local, ssh:<target-id>, runtime:<id>, or a host name"
    },
    'repo unhide': {
      host: "--host <host>          Which host's copy to show: local, ssh:<target-id>, runtime:<id>, or a host name"
    },
    'skills install': {
      agent: '--agent <names>        Comma-separated install targets; default is detected agents',
      force: SKILLS_FORCE_FLAG_HELP
    },
    'skills update': {
      force: SKILLS_FORCE_FLAG_HELP
    },
    'bot report-told': {
      id: "--id <message-id>      A report's message id; repeat for several, or give them positionally"
    },
    'orchestration check': {
      format: '--format               Also render the returned rows as local text'
    },
    'orchestration run-show': {
      removed:
        '--removed              List the Tasks, Dispatches and workers removed from this Run',
      cursor: '--cursor <cursor>      Cursor printed by the previous page of removed work'
    },
    'worktree rm': {
      force:
        '--force                Remove anyway: discards uncommitted and untracked files and unpushed submodule work, deletes a folder Git no longer tracks, and skips proof that terminals and agent sessions stopped; does not force branch deletion'
    },
    'worktree set': {
      unread: '--unread               Mark the workspace unread in the sidebar',
      read: '--read                 Mark the workspace read, clearing the unread dot'
    },
    search: {
      query: '--query <text>         Search text; also accepted as the positional argument',
      scope: '--scope <corpus>       conversation (user and assistant turns) or all (default)',
      fresh: '--fresh                Wait up to 5s for the host to reconcile its index first',
      limit: '--limit <n>            Hits per page (default 20, maximum 100)',
      cursor: '--cursor <cursor>      Opaque cursor printed by the previous page of this search',
      agent: '--agent <id>           Restrict to one agent; repeat for several',
      path: '--path <path>          Restrict to an execution-host path; repeat for several',
      since: '--since <iso>          Only sessions updated at or after this ISO 8601 timestamp',
      sort: '--sort <order>         relevance (default) or newest',
      debug: '--debug                Include the planner route the host used',
      'index-status': '--index-status         Report the index instead of searching'
    },
    ports: {
      all: '--all                  List every listener on the workspace host, not just this workspace'
    },
    snapshot: {
      interactive:
        '--interactive          Only interactive elements (buttons, inputs, links); no page text',
      compact: '--compact              Drop empty structural nodes',
      depth: '--depth <n>            Limit the tree to n levels',
      selector: '--selector <css>       Snapshot only the element matching this CSS selector',
      urls: '--urls                 Include link URLs',
      delta: '--delta                Return only what changed since the last --delta snapshot',
      full: '--full                 Return the whole tree and reset the --delta baseline'
    },
    screenshot: {
      'if-changed':
        '--if-changed           Skip saving when the page looks the same as the last capture',
      annotate: '--annotate             Label interactive elements; label [N] is ref @eN'
    },
    exec: {
      command: '--command <text>       agent-browser command and arguments, e.g. "get text @e3"'
    },
    wait: {
      selector: '--selector <sel>       Wait for an element by ref or CSS selector',
      timeout: '--timeout <ms>         How long to wait for the condition, or a plain pause',
      text: '--text <text>          Wait until this text appears on the page',
      url: '--url <pattern>        Wait until the page URL contains this text or matches a glob',
      load: '--load <state>         Wait for load or domcontentloaded (networkidle only on quiet pages)',
      fn: '--fn <js>              Wait until this JavaScript expression is truthy',
      state: '--state <state>        With --selector, wait for hidden or visible'
    },
    download: {
      selector: '--selector <ref>       Element ref or CSS selector of the download link',
      path: '--path <path>          File path to save the download to'
    },
    highlight: {
      selector: '--selector <ref|css>   Element ref or CSS selector to highlight'
    },
    'mouse click': {
      x: '--x <n>                Viewport CSS pixel x coordinate (matches getBoundingClientRect())',
      y: '--y <n>                Viewport CSS pixel y coordinate (matches getBoundingClientRect())',
      button: '--button <btn>         Mouse button: left (default), right, or middle'
    },
    'mouse move': {
      x: '--x <n>                Viewport CSS pixel x coordinate (matches getBoundingClientRect())',
      y: '--y <n>                Viewport CSS pixel y coordinate (matches getBoundingClientRect())'
    },
    'mouse down': {
      x: '--x <n>                Optional viewport CSS pixel x coordinate (requires --y)',
      y: '--y <n>                Optional viewport CSS pixel y coordinate (requires --x)',
      button: '--button <btn>         Mouse button: left (default), right, middle, back, or forward'
    },
    'mouse up': {
      x: '--x <n>                Optional viewport CSS pixel x coordinate (requires --y)',
      y: '--y <n>                Optional viewport CSS pixel y coordinate (requires --x)',
      button: '--button <btn>         Mouse button: left (default), right, middle, back, or forward'
    },
    'friction report': {
      kind: '--kind <label>         Any short label (up to 40 characters); known categories are normalized, others kept as kindRaw',
      where: '--where <ref>          Optional file path or command where the friction happened',
      severity: '--severity <level>     Optional: blocked, slowed or noticed',
      note: '--note <text>          Concise description of the friction',
      'task-id': '--task-id <id>         Optional task ID to associate with the report',
      'dispatch-id': '--dispatch-id <id>     Optional dispatch ID to associate with the report',
      agent: '--agent <id>           Optional agent identifier',
      'harness-profile':
        '--harness-profile <p>  Optional harness profile (frontier-native or guided)'
    },
    'friction list': {
      since:
        '--since <iso|duration> Only reports at or after this ISO timestamp or duration (e.g. 7d)',
      kind: '--kind <label>         Only reports of this category, or of this raw label',
      limit: '--limit <n>            Maximum reports to return (default 50, max 500)',
      cursor: '--cursor <cursor>      Pagination cursor from the previous page'
    }
  }
