// Encode only on folder changes; re-send each prompt so a child shell's report cannot stick.
export const BASH_CWD_REPORT_BLOCK = `__knotport_osc133_cwd_report() {
  if [[ -n "\${MSYSTEM:-}" && -z "\${WSL_DISTRO_NAME:-}" ]]; then
    # Virtual MSYS mounts need a native path probe; never publish them as Windows root folders.
    case "$PWD" in /[A-Za-z]|/[A-Za-z]/*|//*) ;; *) return 0 ;; esac
  fi
  if [[ "$PWD" != "\${__knotport_cwd_reported-}" ]]; then
    __knotport_cwd_reported=$PWD
    local LC_ALL=C __knotport_e= __knotport_c __knotport_i
    for (( __knotport_i = 0; __knotport_i < \${#PWD}; __knotport_i++ )); do
      __knotport_c=\${PWD:__knotport_i:1}
      case $__knotport_c in
        [A-Za-z0-9/._~-]) __knotport_e+=$__knotport_c ;;
        *) builtin printf -v __knotport_c '%d' "'$__knotport_c"; builtin printf -v __knotport_c '%%%02X' $(( __knotport_c & 255 )); __knotport_e+=$__knotport_c ;;
      esac
    done
    if [[ -n "\${MSYSTEM:-}" && -z "\${WSL_DISTRO_NAME:-}" && "$__knotport_e" != //* ]]; then
      __knotport_e="/\${__knotport_e:1:1}:/\${__knotport_e:3}"
    fi
    __knotport_cwd_encoded=$__knotport_e
  fi
  builtin printf '\\033]7;file://localhost%s\\007' "\${__knotport_cwd_encoded-}"
}`

export const ZSH_CWD_REPORT_BLOCK = `__knotport_cwd_report() {
  builtin emulate -L zsh
  builtin setopt no_multibyte
  if [[ $PWD != \${__knotport_cwd_reported-} ]]; then
    builtin typeset -g __knotport_cwd_reported=$PWD
    local __knotport_e= __knotport_c __knotport_i
    for (( __knotport_i = 1; __knotport_i <= $#PWD; __knotport_i++ )); do
      __knotport_c=$PWD[__knotport_i]
      case $__knotport_c in
        ([A-Za-z0-9/._~-]) __knotport_e+=$__knotport_c ;;
        (*) builtin printf -v __knotport_c '%d' "'$__knotport_c"; builtin printf -v __knotport_c '%%%02X' $(( __knotport_c & 255 )); __knotport_e+=$__knotport_c ;;
      esac
    done
    builtin typeset -g __knotport_cwd_encoded=$__knotport_e
  fi
  builtin printf '\\033]7;file://localhost%s\\007' "\${__knotport_cwd_encoded-}"
}`
