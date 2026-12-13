import { basename, win32 as pathWin32 } from 'node:path'

export const POSIX_SHELL_STARTUP_COMMAND_ENV = 'KNOTPORT_POSIX_SHELL_STARTUP_COMMAND'

export function supportsPosixShellStartupCommand(shellPath: string): boolean {
  const shellName = pathWin32.basename(basename(shellPath)).toLowerCase()
  return shellName === 'bash' || shellName === 'zsh' || shellName === 'fish'
}

export function getBashStartupCommandPromptBlock(): string {
  return `if [[ \${${POSIX_SHELL_STARTUP_COMMAND_ENV}+present} == present ]]; then
  __knotport_remove_startup_command_prompt_hook() {
    local __knotport_item
    local -a __knotport_remaining=()
    if (( BASH_VERSINFO[0] > 5 || (BASH_VERSINFO[0] == 5 && BASH_VERSINFO[1] >= 1) )); then
      for __knotport_item in "\${PROMPT_COMMAND[@]+"\${PROMPT_COMMAND[@]}"}"; do
        [[ "$__knotport_item" == "__knotport_run_startup_command" ]] || __knotport_remaining+=("$__knotport_item")
      done
      PROMPT_COMMAND=("\${__knotport_remaining[@]+"\${__knotport_remaining[@]}"}")
    else
      for __knotport_item in "\${__knotport_prompt_command_suffix[@]+"\${__knotport_prompt_command_suffix[@]}"}"; do
        [[ "$__knotport_item" == "__knotport_run_startup_command" ]] || __knotport_remaining+=("$__knotport_item")
      done
      __knotport_prompt_command_suffix=("\${__knotport_remaining[@]+"\${__knotport_remaining[@]}"}")
    fi
  }
  __knotport_run_startup_command() {
    local __knotport_command="$${POSIX_SHELL_STARTUP_COMMAND_ENV}" __knotport_status
    unset ${POSIX_SHELL_STARTUP_COMMAND_ENV}
    __knotport_remove_startup_command_prompt_hook
    unset -f __knotport_remove_startup_command_prompt_hook
    builtin history -s "$__knotport_command" 2>/dev/null || true
    builtin printf '%s\n' "$__knotport_command"
    eval "$__knotport_command"
    __knotport_status=$?
    unset -f __knotport_run_startup_command
    return "$__knotport_status"
  }
  __knotport_append_prompt_command "__knotport_run_startup_command"
fi`
}
