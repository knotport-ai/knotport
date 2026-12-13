/**
 * A WSL bridge sh/dash/ash pane's ENV file (read once, by interactive shells only, after the login
 * profile). It first hands ENV back to the user's own value, so children see theirs, and sources it.
 * Then, inside WSL, it prefixes PS1 with the folder report; dash has no prompt hook, so the report
 * runs in a command substitution and re-encodes $PWD byte by byte every prompt. bash and busybox
 * ash (fancy prompt, on in Alpine's and Debian's builds) get it inside \\[ \\] so the invisible bytes
 * do not count toward the prompt's width; dash has no line editor to miscount, and would print \\[.
 */
export const SH_WSL_ENV_FILE = `# Knotport WSL bridge sh ENV: restore the user's ENV, then report the folder (OSC 7) at each prompt.
if [ -n "\${KNOTPORT_WSL_USER_ENV:-}" ]; then
  ENV=$KNOTPORT_WSL_USER_ENV
  unset KNOTPORT_WSL_USER_ENV
  # The shell expands ENV's value before reading it; a here-document does the same without
  # parsing the user's quotes as shell syntax.
  eval "IFS= read -r __knotport_user_env <<__KNOTPORT_USER_ENV_EOF
$ENV
__KNOTPORT_USER_ENV_EOF
"
  if [ -r "$__knotport_user_env" ]; then
    . "$__knotport_user_env"
  fi
  unset __knotport_user_env
else
  unset ENV KNOTPORT_WSL_USER_ENV
fi
if [ -n "\${WSL_DISTRO_NAME:-}" ]; then
  __knotport_wsl_cwd_report() {
    LC_ALL=C
    __knotport_p=$PWD
    __knotport_e=
    while [ -n "$__knotport_p" ]; do
      __knotport_r=\${__knotport_p#?}
      __knotport_c=\${__knotport_p%"$__knotport_r"}
      __knotport_p=$__knotport_r
      case $__knotport_c in
        [A-Za-z0-9/._~-]) __knotport_e=$__knotport_e$__knotport_c ;;
        *) __knotport_e=$__knotport_e$(printf '%%%02X' $(( $(printf '%d' "'$__knotport_c") & 255 ))) ;;
      esac
    done
    printf '\\033]7;file://%s\\007' "$__knotport_e"
  }
  case $PS1 in
    *__knotport_wsl_cwd_report*) ;;
    *)
      if [ -n "\${BASH_VERSION:-}" ] || [ -n "\${BB_ASH_VERSION:-}" ]; then
        PS1='\\[$(__knotport_wsl_cwd_report)\\]'"$PS1"
      else
        PS1='$(__knotport_wsl_cwd_report)'"$PS1"
      fi
      ;;
  esac
fi
`
