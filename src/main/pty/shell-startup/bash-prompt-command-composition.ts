export const BASH_PROMPT_COMMAND_COMPOSITION_BLOCK = `# Finish bash-preexec's deferred install now; composing PROMPT_COMMAND would strand its install string.
# Not under function tracing: there Knotport's chained DEBUG trap fires preexec during prompt hooks, pairing the wrong command.
# Not for a multi-element PROMPT_COMMAND before bash 5.1: the install rewrites only element 0, so preexec reports the later elements.
if [[ -n "\${__bp_install_string:-}" && -z "\${__bp_enable_subshells:-}" && ! -o functrace && "\${PROMPT_COMMAND[*]:-}" == *"$__bp_install_string"* ]] &&
  ! shopt -q extdebug &&
  { [[ "\${!PROMPT_COMMAND[*]}" == 0 ]] || (( BASH_VERSINFO[0] > 5 || (BASH_VERSINFO[0] == 5 && BASH_VERSINFO[1] >= 1) )); }; then
  # Its recursion guards skip the install's precmd run (the first prompt runs it) and keep this rcfile out of preexec.
  __bp_inside_precmd=1 __bp_inside_preexec=1
  eval "$__bp_install_string"
  __bp_preexec_interactive_mode=""
  __bp_inside_precmd=0 __bp_inside_preexec=0
fi
__knotport_normalize_prompt_command_part() {
  local __knotport_value="$1" __knotport_output_name="$2" __knotport_character __knotport_chunk
  local __knotport_value_length=\${#1} __knotport_suffix_length=0 __knotport_backslash_length=0
  local __knotport_output_length __knotport_scan_start
  while (( __knotport_value_length - __knotport_suffix_length >= 1024 )); do
    __knotport_scan_start=$(( __knotport_value_length - __knotport_suffix_length - 1024 ))
    __knotport_chunk="\${__knotport_value:__knotport_scan_start:1024}"
    case "$__knotport_chunk" in
      *[!$' \\t\\n;']*) break ;;
      *) __knotport_suffix_length=$(( __knotport_suffix_length + 1024 )) ;;
    esac
  done
  while (( __knotport_suffix_length < __knotport_value_length )); do
    __knotport_character="\${__knotport_value: -__knotport_suffix_length - 1:1}"
    case "$__knotport_character" in
      ' '|$'\\t'|$'\\n'|';') __knotport_suffix_length=$(( __knotport_suffix_length + 1 )) ;;
      *) break ;;
    esac
  done
  __knotport_output_length=$(( \${#__knotport_value} - __knotport_suffix_length ))
  while (( __knotport_output_length - __knotport_backslash_length >= 1024 )); do
    __knotport_scan_start=$(( __knotport_output_length - __knotport_backslash_length - 1024 ))
    __knotport_chunk="\${__knotport_value:__knotport_scan_start:1024}"
    case "$__knotport_chunk" in
      *[!\\\\]*) break ;;
      *) __knotport_backslash_length=$(( __knotport_backslash_length + 1024 )) ;;
    esac
  done
  while (( __knotport_backslash_length < __knotport_output_length )); do
    __knotport_character="\${__knotport_value:__knotport_output_length - __knotport_backslash_length - 1:1}"
    [[ "$__knotport_character" == '\\' ]] || break
    __knotport_backslash_length=$(( __knotport_backslash_length + 1 ))
  done
  # Preserve the first separator when an odd backslash run escapes it.
  if (( __knotport_suffix_length > 0 && __knotport_backslash_length % 2 == 1 )); then
    __knotport_suffix_length=$(( __knotport_suffix_length - 1 ))
    __knotport_backslash_length=0
  fi
  __knotport_output_length=$(( \${#__knotport_value} - __knotport_suffix_length ))
  __knotport_value="\${__knotport_value:0:__knotport_output_length}"
  # Bash 4.4-5.0 scalar prompt evaluation preserves an odd terminal backslash.
  if (( __knotport_suffix_length == 0 && ((BASH_VERSINFO[0] == 4 && BASH_VERSINFO[1] >= 4) || (BASH_VERSINFO[0] == 5 && BASH_VERSINFO[1] == 0)) && __knotport_backslash_length % 2 == 1 )); then
    __knotport_value="$__knotport_value\\\\"
  fi
  printf -v "$__knotport_output_name" '%s' "$__knotport_value"
}
__knotport_restore_prompt_status() {
  return "$1"
}
__knotport_update_user_debug_trap() {
  local __knotport_debug_trap_spec="$1" __knotport_unchanged_debug_trap_spec="$2"
  local __knotport_debug_trap_command
  [[ "$__knotport_debug_trap_spec" != "$__knotport_unchanged_debug_trap_spec" ]] || return 0
  [[ "$__knotport_debug_trap_spec" != "trap -- '__knotport_osc133_preexec' DEBUG" ]] || return 0
  if [[ -z "$__knotport_debug_trap_spec" ]]; then
    __knotport_user_debug_trap=""
    unset __knotport_chained_debug_trap
    return 0
  fi
  __knotport_debug_trap_command="\${__knotport_debug_trap_spec#trap -- }"
  __knotport_debug_trap_command="\${__knotport_debug_trap_command% DEBUG}"
  eval "__knotport_user_debug_trap=$__knotport_debug_trap_command"
  unset __knotport_chained_debug_trap
}
__knotport_run_user_debug_trap() {
  if [[ -n "\${__knotport_user_debug_trap:-}" ]]; then
    eval "$__knotport_user_debug_trap" || true
  fi
}
__knotport_adopt_outer_debug_trap() {
  local __knotport_debug_trap_spec="\${__knotport_outer_debug_trap_spec:-}"
  unset __knotport_outer_debug_trap_spec
  __knotport_update_user_debug_trap "$__knotport_debug_trap_spec" "trap -- '__knotport_osc133_preexec' DEBUG"
}
__knotport_run_prompt_command_array() {
  local __knotport_exit_code="\${__knotport_prompt_status:-$?}" __knotport_prompt_part __knotport_prompt_index __knotport_user_count
  local __knotport_suffix_part
  local __knotport_final_prompt_command
  local __knotport_in_prompt_dispatch=1 __knotport_dispatching_user_prompt_command=""
  unset __knotport_prompt_status
  __knotport_adopt_outer_debug_trap
  trap '__knotport_osc133_preexec' DEBUG
  for __knotport_prompt_part in "\${__knotport_prompt_command_prefix[@]+"\${__knotport_prompt_command_prefix[@]}"}"; do
    if (( __knotport_exit_code == 0 )); then
      eval "$__knotport_prompt_part"
    else
      __knotport_restore_prompt_status "$__knotport_exit_code" || eval "$__knotport_prompt_part"
    fi
  done
  __knotport_user_count=0
  for __knotport_prompt_part in "\${__knotport_prompt_command_array[@]+"\${__knotport_prompt_command_array[@]}"}"; do
    __knotport_user_count=$(( __knotport_user_count + 1 ))
  done
  for (( __knotport_prompt_index = 0; __knotport_prompt_index + 1 < __knotport_user_count; __knotport_prompt_index++ )); do
    __knotport_prompt_part="\${__knotport_prompt_command_array[__knotport_prompt_index]}"
    __knotport_dispatching_user_prompt_command=1
    if (( __knotport_exit_code == 0 )); then
      eval "$__knotport_prompt_part"
    else
      __knotport_restore_prompt_status "$__knotport_exit_code" || eval "$__knotport_prompt_part"
    fi
    __knotport_dispatching_user_prompt_command=""
  done
  if (( __knotport_user_count > 0 )); then
    __knotport_prompt_part="\${__knotport_prompt_command_array[__knotport_user_count - 1]}"
    # Why: keep the final user hook and Knotport suffixes in one status-preserving eval.
    __knotport_final_prompt_command='eval "$__knotport_prompt_part"'
    for __knotport_suffix_part in "\${__knotport_prompt_command_suffix[@]+"\${__knotport_prompt_command_suffix[@]}"}"; do
      __knotport_final_prompt_command+=$'\\n'"$__knotport_suffix_part"
    done
    __knotport_dispatching_user_prompt_command=1
    if (( __knotport_exit_code == 0 )); then
      eval "$__knotport_final_prompt_command"
    else
      __knotport_restore_prompt_status "$__knotport_exit_code" || eval "$__knotport_final_prompt_command"
    fi
    __knotport_dispatching_user_prompt_command=""
  else
    for __knotport_prompt_part in "\${__knotport_prompt_command_suffix[@]+"\${__knotport_prompt_command_suffix[@]}"}"; do
      if (( __knotport_exit_code == 0 )); then
        eval "$__knotport_prompt_part"
      else
        __knotport_restore_prompt_status "$__knotport_exit_code" || eval "$__knotport_prompt_part"
      fi
    done
  fi
  return "$__knotport_exit_code"
}
__knotport_finish_legacy_prompt_dispatch() {
  local __knotport_suffix_part
  if [[ -n "\${__knotport_in_prompt_command:-}" ]]; then
    for __knotport_suffix_part in "\${__knotport_prompt_command_suffix[@]+"\${__knotport_prompt_command_suffix[@]}"}"; do
      eval "$__knotport_suffix_part"
    done
  fi
}
__knotport_normalize_prompt_command() {
  [[ -z "\${__knotport_prompt_command_normalized:-}" ]] || return 0
  local __knotport_prompt_part
  local -a __knotport_normalized=()
  for __knotport_prompt_part in "\${PROMPT_COMMAND[@]+"\${PROMPT_COMMAND[@]}"}"; do
    __knotport_normalize_prompt_command_part "$__knotport_prompt_part" __knotport_prompt_part
    [[ -n "$__knotport_prompt_part" ]] && __knotport_normalized+=("$__knotport_prompt_part")
  done
  __knotport_prompt_command_normalized=1
  if (( BASH_VERSINFO[0] > 5 || (BASH_VERSINFO[0] == 5 && BASH_VERSINFO[1] >= 1) )); then
    PROMPT_COMMAND=("\${__knotport_normalized[@]+"\${__knotport_normalized[@]}"}")
  else
    __knotport_prompt_command_array=("\${__knotport_normalized[@]+"\${__knotport_normalized[@]}"}")
    __knotport_prompt_command_prefix=()
    __knotport_prompt_command_suffix=()
    unset PROMPT_COMMAND
    # Why: PID scope distinguishes legacy prompt dispatch from ordinary user command text.
    __knotport_prompt_status_variable="__knotport_prompt_status_$$"
    __knotport_prompt_status_capture_command="$__knotport_prompt_status_variable=\\$?"
    __knotport_prompt_status_value="\\\${$__knotport_prompt_status_variable}"
    # Why: a changed DEBUG trap misses the capture command, and bash <= 4.3 reverts traps set in functions.
    PROMPT_COMMAND="$__knotport_prompt_status_capture_command; __knotport_in_legacy_prompt_wrapper=1; __knotport_prompt_status=$__knotport_prompt_status_value"'; __knotport_prompt_had_functrace=""; if [[ -o functrace ]]; then __knotport_prompt_had_functrace=1; set +T; fi; __knotport_outer_debug_trap_spec="$(trap -p DEBUG)"; [[ -z "$__knotport_prompt_had_functrace" ]] || set -T; unset __knotport_prompt_had_functrace; __knotport_run_prompt_command_array; __knotport_finish_legacy_prompt_dispatch; trap __knotport_osc133_preexec DEBUG; unset __knotport_in_legacy_prompt_wrapper'
  fi
}
__knotport_prepend_prompt_command() {
  local command="$1"
  __knotport_normalize_prompt_command
  if (( BASH_VERSINFO[0] > 5 || (BASH_VERSINFO[0] == 5 && BASH_VERSINFO[1] >= 1) )); then
    PROMPT_COMMAND=("$command" "\${PROMPT_COMMAND[@]+"\${PROMPT_COMMAND[@]}"}")
  else
    __knotport_prompt_command_prefix=("$command" "\${__knotport_prompt_command_prefix[@]+"\${__knotport_prompt_command_prefix[@]}"}")
  fi
}
__knotport_append_prompt_command() {
  local command="$1"
  __knotport_normalize_prompt_command
  if (( BASH_VERSINFO[0] > 5 || (BASH_VERSINFO[0] == 5 && BASH_VERSINFO[1] >= 1) )); then
    PROMPT_COMMAND+=("$command")
  else
    __knotport_prompt_command_suffix+=("$command")
  fi
}`
