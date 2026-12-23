/** Why Linux agents cannot run in the workspace sandbox, with the command that repairs it. */
export type LinuxSandboxProblem = { message: string; remediation: string }

const INSTALL_BUBBLEWRAP =
  'Install it with `sudo apt install bubblewrap`, or the bubblewrap package of your distribution.'

// Ubuntu 23.10 and newer let only programs with an AppArmor profile create user namespaces, and
// ship the one for bwrap in apparmor-profiles without enabling it.
const ALLOW_USER_NAMESPACES = [
  'On Ubuntu 24.04, turn on the AppArmor profile that allows Bubblewrap:',
  'sudo apt install apparmor-profiles',
  'sudo ln -s /usr/share/apparmor/extra-profiles/bwrap-userns-restrict /etc/apparmor.d/',
  'sudo apparmor_parser -r /etc/apparmor.d/bwrap-userns-restrict',
  'On other systems, set user.max_user_namespaces above zero.'
].join('\n')

export const BUBBLEWRAP_MISSING: LinuxSandboxProblem = {
  message: 'Bubblewrap (bwrap) is not installed.',
  remediation: INSTALL_BUBBLEWRAP
}

export const BUBBLEWRAP_TOO_OLD: LinuxSandboxProblem = {
  message: 'Bubblewrap is older than 0.8.',
  remediation: 'Upgrade the bubblewrap package.'
}

export const USER_NAMESPACES_BLOCKED: LinuxSandboxProblem = {
  message: 'This system does not let Bubblewrap create user namespaces.',
  remediation: ALLOW_USER_NAMESPACES
}

/** Reads the `{"ok":false,"error":...}` line knotport-guard prints when its sandbox cannot start. */
export function linuxSandboxProblem(guardStderr: string): LinuxSandboxProblem {
  if (guardStderr.includes('requires Bubblewrap (bwrap)')) {
    return BUBBLEWRAP_MISSING
  }
  if (guardStderr.includes('requires Bubblewrap 0.8 or newer')) {
    return BUBBLEWRAP_TOO_OLD
  }
  if (guardStderr.includes('requires unprivileged user')) {
    return USER_NAMESPACES_BLOCKED
  }
  return {
    message: 'knotport-guard failed its sandbox check.',
    remediation: guardStderr.trim().slice(-600) || 'Reinstall Knotport and try again.'
  }
}

export function linuxSandboxProblemText({ message, remediation }: LinuxSandboxProblem): string {
  return `Knotport could not start this agent in its workspace sandbox. ${message}\n${remediation}`
}
