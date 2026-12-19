import { KNOTPORT_CLI_SHELL_LAUNCHER } from '../../shared/cli/knotport-cli-display-command'

// How a bot's shell runs Knotport's CLI. Windows shells don't expand the launcher's form.
export const BOT_KNOTPORT_CLI =
  process.platform === 'win32' ? 'knotport' : KNOTPORT_CLI_SHELL_LAUNCHER
