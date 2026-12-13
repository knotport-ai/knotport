/** Capture before Knotport inserts its managed-script shell. */
export const HOOK_PARENT_CAPTURE =
  'KNOTPORT_HOOK_AGENT_PID="${PPID:-}"; export KNOTPORT_HOOK_AGENT_PID; '

const DARWIN_PS_CAPTURE = [
  '    knotport_agent_cmdline=$(exec /bin/ps -p "$knotport_agent_pid" -o ppid=,args= 2>/dev/null)',
  '    knotport_agent_cmdline=${knotport_agent_cmdline#"${knotport_agent_cmdline%%[! ]*}"}',
  '    knotport_agent_ppid=${knotport_agent_cmdline%% *}',
  '    knotport_agent_cmdline=${knotport_agent_cmdline#* }',
  '    knotport_agent_cmdline=${knotport_agent_cmdline#"${knotport_agent_cmdline%%[! ]*}"}',
  // Match the shell on argv[0] only: an agent's prompt in its args can quote this wrapper.
  '    case "${knotport_agent_cmdline%% *}" in sh|*/sh|dash|*/dash|bash|*/bash|zsh|*/zsh)',
  '      case "$knotport_agent_cmdline" in *KNOTPORT_HOOK_AGENT_PID=*)',
  '        case "$knotport_agent_ppid" in ""|0|1|*[!0-9]*) ;; *) knotport_agent_pid=$knotport_agent_ppid ;; esac ;; esac ;; esac',
  // Match the host probe's timezone when comparing local-time lstart strings.
  '    knotport_agent_start=$(TZ=UTC0 LC_ALL=C exec /bin/ps -p "$knotport_agent_pid" -o lstart= 2>/dev/null)',
  '    knotport_agent_start=${knotport_agent_start#"${knotport_agent_start%%[! ]*}"}',
  '    knotport_agent_start=${knotport_agent_start%"${knotport_agent_start##*[! ]}"}',
  '    [ -z "$knotport_agent_start" ] || knotport_agent_process="{\\"pid\\":$knotport_agent_pid,\\"platform\\":\\"darwin\\",\\"startTime\\":\\"$knotport_agent_start\\"}"'
]

/** Linux reads /proc; macOS needs ps. With `reuseOnToolEvents`, a tool event (`knotport_hook_tool_event`, set by
 *  `buildPosixClaudeDecisionModeLines`) takes the pane's last ps answer for the same PID and launch; every other
 *  event asks ps again, and each Claude process sends SessionStart first, so a reused PID never inherits an old
 *  answer. Needs `buildPosixHookMetadataCacheLines` first. */
export function buildHookProcessCapture(options: { reuseOnToolEvents?: boolean } = {}): string[] {
  const darwin = options.reuseOnToolEvents
    ? [
        '    knotport_agent_cache= knotport_agent_cached= knotport_agent_header= knotport_agent_key="$knotport_agent_pid ${#KNOTPORT_AGENT_LAUNCH_TOKEN}:${KNOTPORT_AGENT_LAUNCH_TOKEN:-}"',
        // The pane's header cache file holds the record as its second line.
        '    if knotport_hook_cache_file; then',
        '      knotport_agent_cache=$knotport_hook_cache_path',
        '      knotport_hook_cache_read',
        '      knotport_agent_header=$knotport_hook_cache_line knotport_agent_cached=$knotport_hook_cache_agent',
        '    fi',
        `    case "\${knotport_hook_tool_event:-}:$knotport_agent_cached" in "1:$knotport_agent_key {\\"pid\\":$knotport_agent_pid,\\"platform\\":\\"darwin\\",\\"startTime\\":\\""?*'"}') knotport_agent_process=\${knotport_agent_cached#"$knotport_agent_key "} ;; esac`,
        '    if [ -z "$knotport_agent_process" ]; then',
        ...DARWIN_PS_CAPTURE.map((line) => `  ${line}`),
        // Only the hook's own caller (an unwrapped shell's PID is new on every run), only into a file the header
        // cache made, and never over another live agent sharing the pane, which would evict it on every switch.
        '      knotport_agent_owner=${knotport_agent_cached%% *}',
        '      case "$knotport_agent_owner" in ""|*[!0-9]*|"$knotport_agent_pid") ;; *) ! kill -0 "$knotport_agent_owner" 2>/dev/null || knotport_agent_cache= ;; esac',
        // A failed ps empties the record, so a later tool event can't reuse another process's answer.
        '      knotport_agent_record=${knotport_agent_process:+"$knotport_agent_key $knotport_agent_process"}',
        '      [ ! -f "$knotport_agent_cache" ] || [ "$knotport_agent_pid" != "${KNOTPORT_HOOK_AGENT_PID:-}" ] || [ "$knotport_agent_cached" = "$knotport_agent_record" ] || knotport_hook_cache_write "$knotport_agent_cache" "$knotport_agent_header" "$knotport_agent_record"',
        '    fi'
      ]
    : DARWIN_PS_CAPTURE
  return [
    'knotport_agent_process= knotport_agent_pid="${KNOTPORT_HOOK_AGENT_PID:-}"',
    // Field 2 after the command name is ppid; field 20 is the start time in clock ticks since boot.
    'knotport_agent_stat_fields() { knotport_agent_ppid=${2-}; knotport_agent_start=${20-}; }',
    '[ -z "${KNOTPORT_PANE_KEY:-}" ] || case "$knotport_agent_pid" in ""|*[!0-9]*) ;; *)',
    '  if [ -r "/proc/$knotport_agent_pid/stat" ]; then',
    '    knotport_agent_stat= knotport_agent_line= knotport_agent_boot= knotport_agent_start= knotport_agent_ppid= knotport_agent_cmdline=',
    // Read to EOF: a command name may contain a newline, and the strip below takes the last ") ".
    '    while IFS= read -r knotport_agent_line || [ -n "$knotport_agent_line" ]; do knotport_agent_stat="$knotport_agent_stat$knotport_agent_line "; knotport_agent_line=; done 2>/dev/null < "/proc/$knotport_agent_pid/stat"',
    '    knotport_agent_stat_fields ${knotport_agent_stat##*) }',
    // agy runs hooks via `sh -c`; a shell that forks for it leaves $PPID on that short-lived wrapper.
    '    case "${knotport_agent_stat%%) *}" in *" (sh"|*" (dash"|*" (bash"|*" (zsh")',
    '      while IFS= read -r knotport_agent_line || [ -n "$knotport_agent_line" ]; do knotport_agent_cmdline="$knotport_agent_cmdline$knotport_agent_line "; knotport_agent_line=; done 2>/dev/null < "/proc/$knotport_agent_pid/cmdline"',
    '      case "$knotport_agent_cmdline" in *KNOTPORT_HOOK_AGENT_PID=*)',
    '        case "$knotport_agent_ppid" in ""|0|1|*[!0-9]*) ;; *)',
    '          if [ -r "/proc/$knotport_agent_ppid/stat" ]; then',
    '            knotport_agent_pid=$knotport_agent_ppid knotport_agent_stat= knotport_agent_line= knotport_agent_start=',
    '            while IFS= read -r knotport_agent_line || [ -n "$knotport_agent_line" ]; do knotport_agent_stat="$knotport_agent_stat$knotport_agent_line "; knotport_agent_line=; done 2>/dev/null < "/proc/$knotport_agent_pid/stat"',
    '            knotport_agent_stat_fields ${knotport_agent_stat##*) }',
    '          fi ;; esac ;; esac ;; esac',
    '    IFS= read -r knotport_agent_boot 2>/dev/null < /proc/sys/kernel/random/boot_id',
    '    case "$knotport_agent_start" in ""|*[!0-9]*) ;; *)',
    '      [ -z "$knotport_agent_boot" ] || knotport_agent_process="{\\"pid\\":$knotport_agent_pid,\\"platform\\":\\"linux\\",\\"startTime\\":\\"$knotport_agent_boot:$knotport_agent_start\\"}" ;; esac',
    // Bash sets OSTYPE on macOS; other shells still ask uname.
    '  elif case "${OSTYPE-}" in darwin*) ;; *) [ "$(uname -s 2>/dev/null)" = Darwin ] ;; esac; then',
    ...darwin,
    '  fi ;;',
    'esac',
    ...buildHookTmuxPaneCapture()
  ]
}

/** A tmux pane's own server, socket and pane id: a hook from inside tmux names a conversation its
 *  server, not the Knotport pane, keeps alive; also a lookup hint for the host's attachment check. */
export function buildHookTmuxPaneCapture(): string[] {
  return [
    'knotport_tmux_pane=',
    'case "${TMUX_PANE:-}" in %[0-9]*) [ -z "${TMUX:-}" ] || knotport_tmux_pane="$TMUX_PANE ${TMUX%,*,*}" ;; esac',
    '[ "$knotport_tmux_pane" != "${KNOTPORT_INHERITED_TMUX:-}" ] || knotport_tmux_pane='
  ]
}
