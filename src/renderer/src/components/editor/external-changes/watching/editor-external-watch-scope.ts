/** Recency and retained tabs are not evidence that a recursive stream still has a consumer. */
export function selectWatchEligibleWorkspaceIds(args: {
  activeWorktreeId: string | null
  sourceControlWorkspaceIds: readonly string[]
  liveAgentWorkspaceIds: ReadonlySet<string>
}): ReadonlySet<string> {
  const ids = new Set(args.liveAgentWorkspaceIds)
  if (args.activeWorktreeId) {
    ids.add(args.activeWorktreeId)
  }
  for (const id of args.sourceControlWorkspaceIds) {
    ids.add(id)
  }
  return ids
}
