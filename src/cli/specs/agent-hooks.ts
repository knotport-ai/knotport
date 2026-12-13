import type { CommandSpec } from '../discovery/command-spec'
import { LOCAL_COMMAND_FLAGS } from '../arguments/args'

export const AGENT_HOOK_COMMAND_SPECS: CommandSpec[] = [
  {
    path: ['agent', 'hooks', 'prepare-codex'],
    summary: "Prepare a WSL pane's Knotport-managed Codex home before a shell launch",
    usage: 'knotport agent hooks prepare-codex',
    allowedFlags: [...LOCAL_COMMAND_FLAGS]
  },
  {
    path: ['agent', 'hooks', 'status'],
    summary: 'Show whether Knotport-managed agent status hooks are enabled',
    usage: 'knotport agent hooks status [--json]',
    allowedFlags: [...LOCAL_COMMAND_FLAGS],
    examples: ['knotport agent hooks status', 'knotport agent hooks status --json']
  },
  {
    path: ['agent', 'hooks', 'off'],
    summary: 'Disable Knotport-managed agent status hooks and remove local hook entries',
    usage: 'knotport agent hooks off [--json]',
    allowedFlags: [...LOCAL_COMMAND_FLAGS],
    examples: ['knotport agent hooks off']
  },
  {
    path: ['agent', 'hooks', 'on'],
    summary: 'Enable Knotport-managed agent status hooks',
    usage: 'knotport agent hooks on [--json]',
    allowedFlags: [...LOCAL_COMMAND_FLAGS],
    examples: ['knotport agent hooks on']
  }
]
