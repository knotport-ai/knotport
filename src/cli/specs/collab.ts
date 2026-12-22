import { CONSENSUS_WEIGHTS } from '../../shared/collab/consensus-types'
import { WORK_SIGNAL_STATES } from '../../shared/collab/work-signal'
import { CLI_GLOBAL_FLAGS as GLOBAL_FLAGS } from '../../shared/cli/cli-argument-boundary'
import type { CommandSpec } from '../discovery/command-spec'

export const COLLAB_COMMAND_SPECS: CommandSpec[] = [
  {
    path: ['collab', 'signal', 'set'],
    summary: 'Tell other agents in this Project what you are working on and what you rely on',
    usage: `knotport collab signal set --intent <text> [--touching <text>...] [--assumes <text>...] [--state ${WORK_SIGNAL_STATES.join('|')}] [--json]`,
    allowedFlags: [...GLOBAL_FLAGS, 'intent', 'touching', 'assumes', 'state'],
    repeatableFlags: ['touching', 'assumes'],
    examples: [
      "knotport collab signal set --intent 'Tighten relay host id checks' --assumes 'Host ids are 22 characters'"
    ],
    notes: [
      'Setting it again replaces what you said before. It expires after two hours, or when your session ends.',
      'Write it the way you would tell a colleague; paths and categories are not needed.',
      'Prints who else is active. A real design conflict goes to the owner; you both hear about it.'
    ]
  },
  {
    path: ['collab', 'signal', 'clear'],
    summary: 'Take back your own work signal',
    usage: 'knotport collab signal clear [--json]',
    allowedFlags: [...GLOBAL_FLAGS]
  },
  {
    path: ['collab', 'signal', 'list'],
    summary: 'Show what agents in this Project are working on now',
    usage: 'knotport collab signal list [--json]',
    allowedFlags: [...GLOBAL_FLAGS]
  },
  {
    path: ['collab', 'consensus', 'read'],
    summary: 'Read what this Project agreed on, or one entry in full',
    usage: 'knotport collab consensus read [<id>] [--search <text>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'id', 'search'],
    positionalArgs: ['id'],
    examples: [
      'knotport collab consensus read 12',
      "knotport collab consensus read --search 'relay'"
    ],
    notes: [
      'An id is the number shown in the list (12 or #12) or the full c_ id.',
      '--search also finds proposals, settled conflicts and entries nobody used for a month.'
    ]
  },
  {
    path: ['collab', 'consensus', 'propose'],
    summary: 'Propose a decision others in this Project should follow',
    usage: `knotport collab consensus propose --claim <text> [--why <text>] [--rejected <text>...] [--weight ${CONSENSUS_WEIGHTS.join('|')}] [--supersedes <id>] [--json]`,
    allowedFlags: [...GLOBAL_FLAGS, 'claim', 'why', 'rejected', 'weight', 'supersedes'],
    repeatableFlags: ['rejected'],
    examples: [
      "knotport collab consensus propose --claim 'Route leases last 45 seconds' --why 'Phones reconnect within 30'"
    ],
    notes: ['It takes effect once the owner agrees. Keep working in the meantime.']
  },
  {
    path: ['collab', 'consensus', 'challenge'],
    summary: 'Say that your work conflicts with a consensus or with another agent',
    usage:
      'knotport collab consensus challenge (<id> | --signal <id>) --because <text> [--propose <text>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'id', 'signal', 'because', 'propose'],
    positionalArgs: ['id'],
    examples: [
      "knotport collab consensus challenge 12 --because 'The published format has 22 characters'"
    ],
    notes: [
      'The owner decides. Until then hold the part it touches; everything else can continue.',
      'Signal ids come from knotport collab signal list.'
    ]
  }
]
