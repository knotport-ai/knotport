import type { CommandSpec } from '../discovery/command-spec'
import { CLI_GLOBAL_FLAGS as GLOBAL_FLAGS } from '../../shared/cli/cli-argument-boundary'

export const VERIFY_COMMAND_SPECS: CommandSpec[] = [
  {
    path: ['verify', 'end-state'],
    summary: 'Grade a candidate tree with an immutable base-ref verifier',
    usage:
      'knotport verify end-state (--task-dir <path> | --task-id <id> | --verifier-dir <path>) --candidate <path> [--base <ref>] [--db <sqlite>] [--results <dir>] [--expected-verifier-sha <sha>] [--repo-root <path>] [--sandbox auto|none|guard] [--json]',
    allowedFlags: [
      ...GLOBAL_FLAGS,
      'task-dir',
      'task-id',
      'verifier-dir',
      'candidate',
      'base',
      'db',
      'results',
      'expected-verifier-sha',
      'repo-root',
      'sandbox'
    ],
    notes: [
      'Local-only. Reads the task spec and/or verifier directory from the committed --base ref (default HEAD) of the grading repository, never from the candidate or the working tree.',
      'Refuses to score (exit 2) when the base verifier does not match the task pin or --expected-verifier-sha: a 40-hex value is compared with the git tree hash, a 64-hex value with the SHA-256 directory checksum.',
      'Also refuses when the KP-Bench runner in the grading checkout differs from --base or lives inside the candidate, because that runner does the grading.',
      'The verifier runs from a read-only temporary copy with a scrubbed environment and the task timeoutSeconds limit; --db is passed as a read-only copy. --sandbox guard (or auto with KNOTPORT_GUARD_BIN set) adds the knotport-guard read-only sandbox.',
      'Exit codes: 0 pass, 1 fail (including timeouts), 2 refused. --json prints the stamped verdict and a mergeReady reference (verdictPath, verifierSha, pass).',
      '--task-id looks the task up under benchmarks/kp-bench/tasks at the base ref; --verifier-dir runs any committed verifier directory (verify.mjs or index.mjs) without a task.yaml.'
    ],
    examples: [
      'knotport verify end-state --task-dir benchmarks/kp-bench/tasks/C1/C1.0-smoke --candidate ../worker-tree --results /tmp/c1-verdict',
      'knotport verify end-state --task-id C1.0-smoke --candidate ../worker-tree --base main --json',
      'knotport verify end-state --verifier-dir verify --candidate ../worker-tree --base main --json'
    ]
  }
]
