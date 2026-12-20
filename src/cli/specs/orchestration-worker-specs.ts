import { CLI_GLOBAL_FLAGS as GLOBAL_FLAGS } from '../../shared/cli/cli-argument-boundary'
import type { CommandSpec } from '../discovery/command-spec'

export const ORCHESTRATION_WORKER_COMMAND_SPECS: CommandSpec[] = [
  {
    path: ['orchestration', 'worker-start'],
    summary: 'Start one supervised worker on the Run home or a connected Knotport server',
    usage:
      'knotport orchestration worker-start (--task <task_id> | --spec <text> | --spec-file <path|->) [--keep-open] [--on <saved-environment>] [--worktree <current|selector|new-child|new-top-level>] (--agent <agent> | --terminal <handle>) [--task-title <text>] [--deps <json_array>] [--parent <task_id>] [--model <id>] [--effort <level>] [--name <name>] [--repo <selector>] [--base-branch <ref>] [--display-name <text>] [--comment <text>] [--read-only] [--setup <run|skip|inherit>] [--retry-of <dispatch_id>] [--force-retry --reason <text>] [--time-budget <dur|ms>] [--timeout-ms <n>] [--token-budget <n>] [--pacing <quick|thorough>] [--done-means <text>] [--check <cmd>...] [--run <run_id>] [--from <handle>] [--retry-request <id>] [--item <n>] [--for <message_id>] [--harness-profile <frontier-native|guided>] [--isolation <filesystem|backend|context|verification>] [--json]',
    allowedFlags: [
      ...GLOBAL_FLAGS,
      'task',
      'spec',
      'spec-file',
      'keep-open',
      'task-title',
      'deps',
      'parent',
      'on',
      'worktree',
      'name',
      'repo',
      'base-branch',
      'display-name',
      'comment',
      'read-only',
      'setup',
      'agent',
      'model',
      'effort',
      'terminal',
      'retry-of',
      'force-retry',
      'reason',
      'time-budget',
      'timeout-ms',
      'token-budget',
      'pacing',
      'done-means',
      'check',
      'run',
      'from',
      'retry-request',
      'item',
      'for',
      'harness-profile',
      'isolation'
    ],
    booleanFlags: ['read-only', 'force-retry'],
    valueFlags: ['check'],
    repeatableFlags: ['check'],
    identityFlagRoles: { from: 'caller', terminal: 'target' },
    flagHelp: {
      on: '--on <server>          Start the worker on this saved server; the Run stays here',
      worktree:
        '--worktree <selector>  current, an existing worktree selector, new-child or new-top-level',
      agent: '--agent <agent>        Agent id enabled on the worker server, e.g. claude or codex',
      terminal: '--terminal <handle>    Give the task to this existing agent terminal',
      'read-only':
        '--read-only            Review or investigation: skips setup; does not block writes',
      item: '--item <n>             Link the worker to this bot item (not with --on)',
      'retry-of':
        '--retry-of <dispatch_id> Retry a failed Dispatch in its workspace unless --worktree or --terminal is set',
      'force-retry':
        '--force-retry          Override the verification retry limit (requires --reason)',
      reason: '--reason <text>        Why --force-retry is overriding the verification retry limit',
      'time-budget':
        '--time-budget <dur|ms> Wall-clock budget (e.g. 15m, 1h30m, or ms); --timeout-ms is an alias',
      'token-budget':
        '--token-budget <n>     Advisory token budget shown in the worker resource meter',
      pacing: '--pacing <mode>        Pacing guidance for the worker: quick or thorough',
      'done-means':
        '--done-means <text>    Checkable completion criteria rendered in the worker brief',
      check: '--check <cmd>          Verification check command rendered in the brief (repeatable)',
      'harness-profile':
        '--harness-profile <p>  Active profile for the Dispatch: frontier-native or guided',
      isolation:
        '--isolation <mode>     Recorded on the Dispatch: filesystem, backend, context or verification'
    },
    notes: [
      'Use --read-only for review or investigation in a new worktree. This skips setup and cache seeding. It does not restrict filesystem writes.',
      "--item <n> (from a bot's own chat) links the worker to that item and moves your own item to In progress, unless it still asks your owner a question (it stays Needs you); another bot's item keeps its status. It can't be combined with --on. Link every worker you start for an item, reviewers included.",
      '--for <message id> links the worker to a question you took and are starting it to answer. The start never fails on it: the receipt says when the question could not be linked, and why.',
      '--harness-profile <frontier-native|guided> and --isolation <filesystem|backend|context|verification> are recorded on the Dispatch (a retry or follow-up without them keeps the earlier ones); active profile knobs govern how the worker runs (see knotport harness profile).',
      '--time-budget accepts milliseconds (e.g. 90000) or human durations (e.g. 30s, 15m, 1h30m) and sets the Dispatch wall-clock budget (--timeout-ms acts as an alias when --time-budget is omitted). --token-budget sets an advisory token budget shown on the resource meter. --pacing quick|thorough tunes worker pacing.',
      '--done-means <text> and repeatable --check <cmd> persist completion criteria on the Task and render them in the worker brief.',
      '--force-retry --reason <text> overrides the per-task verification retry limit when retrying a failed Dispatch with --retry-of.',
      'Only when helpers are explicitly authorized, start the spec with the line "Allow sub-dispatch." to include helper guidance within the nesting limit.',
      'With --spec and no bound Run, a coordinator gets a new Run bound to it, named after the Task title; the receipt names the Run it created or joined.',
      'Current and existing worktrees never rerun setup; a fresh agent terminal is created unless --terminal is explicit.',
      "When reusing --terminal, omit --worktree to start in that terminal's own workspace; current means the coordinator worktree.",
      "Reusing a settled worker's terminal with --terminal before its autoReleaseAt cancels that automatic release; after it, the start is refused while the release runs.",
      'A terminal the user kept open takes --terminal work and stays kept open.',
      '--agent takes a Knotport agent id enabled on the worker server, such as claude, codex, copilot, cursor, antigravity, dsh, muse, zcode, opencode, or opencode2.',
      '--model supports Claude, Codex, Copilot, Cursor, Antigravity, Grok, and Muse opaque provider model ids; --effort requires --model. OMP also takes its model roles and selectors (such as @worker or provider/model:level), with --effort as its thinking level. Neither can combine with --terminal. OpenCode model selection requires an existing worktree, a verified execution-host CLI, and an available model; effort is unsupported. Pi takes a provider/id --model and maps --effort to its --thinking level (off, minimal, low, medium, high, xhigh, max). DeepSeek Harness (dsh) takes a provider/model or bare model id and optional --effort in Chat mode. Other agents, including zcode, launch with the model from their own config.',
      'Finished workers close on their own unless started with --keep-open; a worker started in a new worktree (new-child or new-top-level) is kept open when the receipt says keepOpenByDefault, so release it when no one will use its chat.',
      'New worktrees use agent-first creation; without --setup, setup runs unless the project turns it off. Repository start-immediately runs setup beside the agent; wait-for-setup gates agent readiness and task input.',
      'New worktrees without --name get the name Knotport gives an unnamed workspace; the receipt names it. Servers older than this change still require --name.',
      'Creation flags (--name, --repo, --base-branch, --display-name, --comment, --setup) are rejected for current/existing worktrees. Use exact --repo on the selected server; project/host convenience routing remains on worktree create.',
      'Without --on a start never picks a server: it runs on the Knotport this command reaches. That is this machine unless --environment, KNOTPORT_ENVIRONMENT or a pairing code selects another; --environment local pins it here. To find the server a project is set up on, run `knotport project setups --environment <id>` for each server `knotport host list` prints.',
      "How the worker runs follows the user's own setting for new agent tabs; there is no flag for it and no caller needs to ask. A dispatch the setting cannot apply to still starts, so the placement, agent, and launch options passed here are always the ones honoured.",
      'Drive every worker the same way whichever way it was started: the same orchestration verbs, the same handle. Mail, dispatch, worker-show, worker-read and the whole lifecycle behave identically. The start receipt records which one ran, for operators and telemetry.',
      'Not every worker has a terminal. Read output with worker-read --source auto or --source transcript, which always work; --source terminal is refused when there is none, and knotport terminal verbs do not accept every worker handle. Nothing above needs you to know which kind you have — the orchestration verbs cover all of them.',
      '--on selects only the worker server; the Run and this command remain on the current Knotport server.',
      'With --on, use an exact remote selector, new-child or new-top-level (new-child and new-top-level need a remote --repo); new-child nests the server worktree under your workspace, or starts it top-level with a warning when that server is too old to nest across machines. Remote current is invalid.',
      "--retry-of needs --task naming the failed Task (--spec creates a new one). Without --worktree or --terminal, it reuses the retried Dispatch's workspace on the same machine (failing if that workspace is gone or unrecorded); repeat the same --on to retry on that computer, or pass --worktree to retry on a different machine (without --terminal, --agent defaults from the retried Dispatch, and --model/--effort carry over as a unit when neither is passed and supported on the retry target).",
      'Retrying a remote-owned Dispatch here keeps only --agent, not --model or --effort, because this Knotport stores no start options for server-owned workers.',
      '--spec-file reads the spec from a file (relative to the current directory) or stdin (-) on this machine, so quotes and backticks need no shell escaping.',
      '--keep-open keeps the worker open after it finishes, as worker-keep-open does right after start.',
      'The call exits 0 for ready, and in the concise view for a start whose turn was not yet observed (--full exits 1 for anything but ready). Failed or outcome_unknown exits 1 and JSON includes stage/failedStage, setup, effects, residualResources, and recovery commands when needed.'
    ]
  },
  {
    path: ['orchestration', 'worker-show'],
    summary: 'Inspect one supervised worker Dispatch',
    usage: 'knotport orchestration worker-show --dispatch <dispatch_id> [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'dispatch'],
    notes: [
      'A Dispatch created by orchestration dispatch is shown as unsupervised and reports the exact adopted terminal when its identity is still provable.',
      'observation.agentWait names a worker parked on a prompt only a human can answer, with the evidence that proved it (hook, prompt-text, or title). Null means Knotport looked and found no wait. An absent field means it never looked — an older host, an unverifiable worker identity, an unreadable pane, or an agent probe that did not answer in time — and never means the worker is not waiting. A waiting worker is healthy, not failed.',
      'usage holds the token spend recorded for the Dispatch from live Claude and Codex chat sessions: input, output, cached and cache-write input tokens, summed over every session and turn. Fields listed in usage.unreported_fields are never reported by a contributing agent, so their sums are lower bounds; usage is null when nothing was recorded.'
    ]
  },
  {
    path: ['orchestration', 'worker-read'],
    summary: 'Read bounded output from one supervised worker',
    usage:
      'knotport orchestration worker-read --dispatch <dispatch_id> [--source <auto|transcript|terminal>] [--cursor <cursor>] [--limit <n>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'dispatch', 'source', 'cursor', 'limit'],
    notes: [
      'The default auto source uses an exact hook-reported transcript when available and otherwise returns labeled terminal output.',
      'A Dispatch created by orchestration dispatch reads from its adopted terminal with worker status unsupervised.',
      'Output stays readable after the terminal is released, including an automatic release after worker_done.',
      'A returned cursor is pinned to the exact source; start a fresh read if Knotport reports source_changed.'
    ]
  },
  {
    path: ['orchestration', 'worker-stop'],
    destructive: true,
    summary: 'Fence one Dispatch and stop its supervised agent terminal and its helpers',
    usage:
      'knotport orchestration worker-stop --dispatch <dispatch_id> [--retry-request <id>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'dispatch', 'retry-request'],
    notes: [
      'A Dispatch created by orchestration dispatch is fenced without closing its unsupervised terminal process.',
      'processAction closed_agent_terminal means Knotport issued the close (do not also run terminal close); stop_unknown exits 1 and may still report it when the agent exit was not proven.',
      'Also stops every helper it started and theirs, listed in helpers; a helper the user kept open is listed and keeps running.',
      'Also closes the startup tabs its start opened, the setup terminal once setup has finished (a failed setup stays open), and terminals its agent created without --keep-open; a setup still running keeps running.',
      'Never deletes the worktree or touches unrelated processes.'
    ]
  },
  {
    // Gated by a user setting; the escalation names it only when on, so group help never does.
    path: ['orchestration', 'approve'],
    hidden: true,
    summary:
      "Allow a worker's permission prompt with a reason, when the user lets coordinators approve",
    usage:
      'knotport orchestration approve --dispatch <dispatch_id> --prompt <approval_id> --reason <text> [--from <handle>] [--retry-request <id>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'dispatch', 'prompt', 'reason', 'from', 'retry-request'],
    identityFlagRoles: { from: 'caller' },
    notes: [
      "Refused unless the user turned on Let coordinators approve worker permission prompts in Knotport's settings on the machine running the worker; the escalation shows this command only then.",
      "The user still sees Allow and Deny; the first answer wins. A prompt the worker's agent lets only a person approve is refused and stays with the user.",
      "Knotport picks the prompt's own allow-once option, never a standing rule."
    ]
  },
  {
    path: ['orchestration', 'deny'],
    summary: "Deny a worker's permission prompt with a reason; the worker carries on",
    usage:
      'knotport orchestration deny --dispatch <dispatch_id> --prompt <approval_id> --reason <text> [--from <handle>] [--retry-request <id>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'dispatch', 'prompt', 'reason', 'from', 'retry-request'],
    identityFlagRoles: { from: 'caller' },
    notes: [
      'The approval id is in the escalation that reported the prompt. Agents can allow one only with orchestration approve, when the user allows it.',
      "Knotport picks the prompt's own refuse-once option, never a standing rule or a stop, and refuses when there is none.",
      "When the agent's prompt takes no message, the reason reaches the worker as its next mail."
    ]
  },
  {
    path: ['orchestration', 'worker-abandon'],
    summary: 'Fence a worker without claiming its process stopped',
    usage:
      'knotport orchestration worker-abandon --dispatch <dispatch_id> [--retry-request <id>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'dispatch', 'retry-request'],
    notes: ['Retains all possibly-live resources and performs no process or filesystem action.']
  },
  {
    path: ['orchestration', 'worker-release'],
    destructive: true,
    summary: 'Release the terminal of one settled supervised worker',
    usage:
      'knotport orchestration worker-release --dispatch <dispatch_id> [--retry-request <id>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'dispatch', 'retry-request'],
    notes: [
      'Post-completion cleanup for a settled (succeeded or failed) worker; closes only the exact coordinator-owned agent terminal of that worker.',
      'A settled Dispatch created by orchestration dispatch has no owned terminal resource and is reported retained without process action.',
      "worker-read afterwards reads the worker's own transcript or chat history while it still exists; a worker with none, or whose original is gone, reads as no longer available.",
      "Also closes the startup tabs the worker's start opened, the setup terminal once setup has finished (a failed setup stays open), and terminals its agent created without --keep-open; a setup still running keeps running.",
      'Never closes reused or pre-existing terminals, terminals the user kept open, or unproven identities.',
      'Idempotent: repeating the call reports already_released. Only release_unknown exits 1; retained, release_pending, and already_released exit 0.',
      'On a runtime that advertises orchestration.worker-auto-release.v1, an accepted worker_done already schedules this release about 2 minutes later (autoReleaseAt in worker-show and worker-list); call it only to release sooner or to clear a worker-keep-open. Chat workers follow autoReleaseAt too. autoReleaseAt is absent while its agent works again, and set afresh when it next goes idle.'
    ]
  },
  {
    path: ['orchestration', 'worker-keep-open'],
    summary: 'Keep a worker open after it finishes',
    usage:
      'knotport orchestration worker-keep-open --dispatch <dispatch_id> [--retry-request <id>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'dispatch', 'retry-request'],
    notes: [
      'Records a durable user-requested exception; a later explicit worker-release clears it and releases the terminal.',
      'Cancels the automatic release an accepted worker_done schedules; it also works on an active worker, before it reports.',
      'For a worker on a connected server, the retain is recorded on that server when it supports automatic release.',
      'A settled Dispatch created by orchestration dispatch has no owned terminal resource and is reported retained without process action.',
      'Performs no process or filesystem action.'
    ]
  },
  {
    // Old name of worker-keep-open; hidden so it runs for existing scripts but is never suggested.
    path: ['orchestration', 'worker-retain'],
    hidden: true,
    summary: 'Keep a worker open after it finishes (old name of worker-keep-open)',
    usage:
      'knotport orchestration worker-retain --dispatch <dispatch_id> [--retry-request <id>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'dispatch', 'retry-request']
  },
  {
    path: ['orchestration', 'worker-list'],
    summary: 'List supervised worker terminal resource accounting',
    usage:
      'knotport orchestration worker-list [--run <run_id>] [--terminal-state <active|reclaimable|retained|release_pending|release_unknown|released>] [--include-remote] [--on <server>] [--cursor <cursor>] [--limit <1-100>] [--json]',
    allowedFlags: [
      ...GLOBAL_FLAGS,
      'run',
      'terminal-state',
      'include-remote',
      'on',
      'cursor',
      'limit'
    ],
    notes: [
      'Terminal state is process accounting and is reported separately from Task status; a completed Task can still own a live terminal.',
      'A reclaimable worker with resource.autoReleaseAt is released automatically at that time unless it is reused with worker-start --terminal or kept open (worker-keep-open, worker-start --keep-open, or the user).',
      'Context-only Dispatches created by orchestration dispatch are included as unsupervised with terminal state retained.',
      'Returns at most 100 local rows, newest first, by default; --include-remote adds connected-server observations when the host supports fleet listing. Continue with the opaque nextCursor value unchanged.',
      'Without --run the list is scoped to the Run bound to the calling terminal, and to every Run when there is no binding; the receipt reports which in scope.source (flag, bound, or all).',
      "--on <server> lists that paired server's own workers for your Run there (or all of them without a Run), paged with its own cursor."
    ]
  }
]
