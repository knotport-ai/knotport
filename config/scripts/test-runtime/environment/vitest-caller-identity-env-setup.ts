// Clear the launching terminal’s inherited Knotport identity so test branches depend on fixture env, not which agent launched runner.
// Clear the launching terminal's identity too: macOS /etc/zshrc and /etc/bashrc source /etc/{zsh,bash}rc_$TERM_PROGRAM.
for (const name of [
  'KNOTPORT_AGENT_SESSION_ID',
  'KNOTPORT_STRUCTURED_SESSION',
  'KNOTPORT_WORKTREE_ID',
  'KNOTPORT_WORKSPACE_ID',
  'KNOTPORT_RUNTIME_SOURCE_ID',
  'KNOTPORT_RUNTIME_SOURCE_INCARNATION',
  'KNOTPORT_RUNTIME_SOURCE_PROFILE_PATH',
  'TERM_PROGRAM',
  'TERM_PROGRAM_VERSION',
  'TERM_SESSION_ID'
]) {
  delete process.env[name]
}
