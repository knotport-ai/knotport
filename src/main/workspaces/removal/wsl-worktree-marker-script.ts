import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import type { RemoveLocalWorktreeMarkerOptions } from './local-worktree-filesystem'

const PARSE_KNOTPORT_GITDIR_LINE = [
  'knotport_line=$(LC_ALL=C head -n 1 ./.git)',
  'knotport_line="${knotport_line%"${knotport_line##*[![:space:]]}"}"',
  'case "$knotport_line" in [Gg][Ii][Tt][Dd][Ii][Rr]:*) knotport_gitdir=${knotport_line#*:}; knotport_gitdir="${knotport_gitdir#"${knotport_gitdir%%[![:space:]]*}"}" ;; *) knotport_gitdir="" ;; esac'
].join(' && ')

const VERIFY_MARKER_BATCH_AND_RM = quotePosixShell(
  [
    'knotport_t=$1; knotport_rm=$2; knotport_mid=$3; knotport_sgd=$4; shift 4;',
    '[ "$(LC_ALL=C stat -c \'%F#%d:%i\' -- "$knotport_t" 2>/dev/null)" = "$knotport_rm" ] || exit 4;',
    '[ "$(LC_ALL=C stat -c \'%F#%d:%i\' -- . 2>/dev/null)" = "$knotport_rm" ] || exit 4;',
    "if knotport_m=$(LC_ALL=C stat -c '%F#%d:%i' -- ./.git 2>&1); then",
    "case \"$knotport_m\" in 'regular file#'*|'regular empty file#'*) ;; *) exit 4 ;; esac;",
    '[ "${knotport_m#*#}" = "$knotport_mid" ] || exit 4;',
    'knotport_line=$(LC_ALL=C head -n 1 ./.git) || exit 4;',
    'knotport_line="${knotport_line%"${knotport_line##*[![:space:]]}"}";',
    'case "$knotport_line" in [Gg][Ii][Tt][Dd][Ii][Rr]:*) knotport_gd=${knotport_line#*:}; knotport_gd="${knotport_gd#"${knotport_gd%%[![:space:]]*}"}" ;; *) knotport_gd="" ;; esac;',
    '[ "$knotport_gd" = "$knotport_sgd" ] || exit 4;',
    'LC_ALL=C exec rm -rf -- "$@";',
    "else case \"$knotport_m\" in *': No such file or directory'|*': Not a directory') exit 0 ;; *) printf '%s\\n' \"$knotport_m\" >&2; exit 1 ;; esac; fi"
  ].join(' ')
)

const VERIFY_MARKERLESS_BATCH_AND_RM = quotePosixShell(
  [
    'knotport_t=$1; knotport_rm=$2; shift 2;',
    '[ "$(LC_ALL=C stat -c \'%F#%d:%i\' -- "$knotport_t" 2>/dev/null)" = "$knotport_rm" ] || exit 4;',
    '[ "$(LC_ALL=C stat -c \'%F#%d:%i\' -- . 2>/dev/null)" = "$knotport_rm" ] || exit 4;',
    "if LC_ALL=C stat -c '%F' -- ./.git >/dev/null 2>&1; then exit 4; fi;",
    'LC_ALL=C exec rm -rf -- "$@"'
  ].join(' ')
)

// Pin the sweep to a subshell cwd verified against knotport_root_meta, re-verify before each rm batch, and exit the subshell before rmdir (#16463).
export function buildWslMarkerLastScript(
  target: string,
  {
    expectedMarker,
    forbidAnyMarker = false,
    expectedRoot,
    requireMarker = false
  }: RemoveLocalWorktreeMarkerOptions
): string {
  const expectedClause = forbidAnyMarker
    ? ' || true'
    : expectedMarker !== undefined
      ? ` || [ "$knotport_gitdir#$knotport_marker_ino" != ${quotePosixShell(expectedMarker)} ]`
      : ''
  const expectedRootClause =
    expectedRoot !== undefined
      ? `if [ "\${knotport_root_meta#*#}" != ${quotePosixShell(expectedRoot)} ]; then exit 4; fi;`
      : ''
  const markerlessBranch = requireMarker
    ? "if LC_ALL=C stat -c '%F' -- ./.git >/dev/null 2>&1; then exit 4; fi;"
    : [
        "if LC_ALL=C stat -c '%F' -- ./.git >/dev/null 2>&1; then exit 4; fi &&",
        `knotport_find_status=0; LC_ALL=C find -P . -mindepth 1 -maxdepth 1 ! -name .git -exec sh -c ${VERIFY_MARKERLESS_BATCH_AND_RM} sh "$knotport_target" "$knotport_root_meta" {} + || knotport_find_status=$?;`,
        'knotport_cur_root=$(LC_ALL=C stat -c \'%F#%d:%i\' -- "$knotport_target") || exit $? &&',
        'case "$knotport_cur_root" in \'directory#\'*) ;; *) echo "Refusing to delete non-directory worktree path" >&2; exit 3 ;; esac &&',
        'if [ "$knotport_cur_root" != "$knotport_root_meta" ]; then exit 4; fi &&',
        "if knotport_after=$(LC_ALL=C stat -c '%F' -- ./.git 2>&1); then exit 4;",
        'else case "$knotport_after" in *\': No such file or directory\'|*\': Not a directory\') if [ "$knotport_find_status" -ne 0 ]; then exit "$knotport_find_status"; fi ;; *) printf \'%s\\n\' "$knotport_after" >&2; exit 1 ;; esac; fi;'
      ].join(' ')
  return [
    `knotport_target=${target};`,
    'knotport_root_meta=$(LC_ALL=C stat -c \'%F#%d:%i\' -- "$knotport_target") || exit $?;',
    'case "$knotport_root_meta" in \'directory#\'*) ;; *) echo "Refusing to delete non-directory worktree path" >&2; exit 3 ;; esac;',
    expectedRootClause,
    '( cd -P -- "$knotport_target" || exit $?;',
    "knotport_pwd_meta=$(LC_ALL=C stat -c '%F#%d:%i' -- .) || exit $?;",
    'if [ "$knotport_pwd_meta" != "$knotport_root_meta" ]; then exit 4; fi;',
    "if knotport_meta=$(LC_ALL=C stat -c '%F#%d:%i#%i' -- ./.git 2>&1); then knotport_has_git=1;",
    "else case \"$knotport_meta\" in *': No such file or directory'|*': Not a directory') knotport_has_git=0 ;; *) printf '%s\\n' \"$knotport_meta\" >&2; exit 1 ;; esac; fi;",
    'if [ "$knotport_has_git" = 1 ]; then',
    "case \"$knotport_meta\" in 'regular file#'*|'regular empty file#'*) ;; *) exit 4 ;; esac &&",
    'knotport_rest=${knotport_meta#*#} && knotport_marker_id=${knotport_rest%#*} && knotport_marker_ino=${knotport_rest#*#} &&',
    `${PARSE_KNOTPORT_GITDIR_LINE} &&`,
    `if [ -z "$knotport_gitdir" ]${expectedClause}; then exit 4; fi &&`,
    'knotport_saved_gitdir=$knotport_gitdir &&',
    `knotport_find_status=0; if [ -n "$(LC_ALL=C find -P . -mindepth 1 -maxdepth 1 -name .git -print)" ]; then LC_ALL=C find -P . -mindepth 1 -maxdepth 1 ! -name .git -exec sh -c ${VERIFY_MARKER_BATCH_AND_RM} sh "$knotport_target" "$knotport_root_meta" "$knotport_marker_id" "$knotport_saved_gitdir" {} + || knotport_find_status=$?; else LC_ALL=C find -P . -mindepth 1 -maxdepth 1 \\( ! -iname .git -o ! -samefile ./.git \\) -exec sh -c ${VERIFY_MARKER_BATCH_AND_RM} sh "$knotport_target" "$knotport_root_meta" "$knotport_marker_id" "$knotport_saved_gitdir" {} + || knotport_find_status=$?; fi;`,
    'knotport_cur_root=$(LC_ALL=C stat -c \'%F#%d:%i\' -- "$knotport_target") || exit $? &&',
    'case "$knotport_cur_root" in \'directory#\'*) ;; *) echo "Refusing to delete non-directory worktree path" >&2; exit 3 ;; esac &&',
    'if [ "$knotport_cur_root" != "$knotport_root_meta" ]; then exit 4; fi &&',
    "if knotport_after=$(LC_ALL=C stat -c '%F#%d:%i' -- ./.git 2>&1); then",
    "case \"$knotport_after\" in 'regular file#'*|'regular empty file#'*) ;; *) exit 4 ;; esac &&",
    'if [ "${knotport_after#*#}" != "$knotport_marker_id" ]; then exit 4; fi &&',
    `${PARSE_KNOTPORT_GITDIR_LINE} &&`,
    'if [ "$knotport_gitdir" != "$knotport_saved_gitdir" ]; then exit 4; fi &&',
    'if [ "$knotport_find_status" -ne 0 ]; then exit "$knotport_find_status"; fi &&',
    'LC_ALL=C rm -f -- ./.git;',
    'else case "$knotport_after" in *\': No such file or directory\'|*\': Not a directory\') if [ "$knotport_find_status" -ne 0 ]; then exit "$knotport_find_status"; fi ;; *) printf \'%s\\n\' "$knotport_after" >&2; exit 1 ;; esac; fi;',
    'else',
    markerlessBranch,
    'fi ) || exit $?;',
    'knotport_cur_root=$(LC_ALL=C stat -c \'%F#%d:%i\' -- "$knotport_target") || exit $?;',
    'case "$knotport_cur_root" in \'directory#\'*) ;; *) echo "Refusing to delete non-directory worktree path" >&2; exit 3 ;; esac;',
    'if [ "$knotport_cur_root" != "$knotport_root_meta" ]; then exit 4; fi;',
    'if ! LC_ALL=C rmdir -- "$knotport_target"; then',
    'if LC_ALL=C stat -c \'%F\' -- "$knotport_target/.git" >/dev/null 2>&1; then exit 4; fi;',
    `if [ -n "$(LC_ALL=C ls -A -- "$knotport_target" 2>/dev/null)" ]; then exit ${requireMarker ? '4' : '5'}; fi;`,
    'exit 1;',
    'fi'
  ]
    .filter(Boolean)
    .join(' ')
}
