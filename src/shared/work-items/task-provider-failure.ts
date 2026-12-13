export type TaskProviderErrorCode =
  | 'linear.issuesLoadFailed'
  | 'linear.notConnected'
  | 'linear.createFailed'
  | 'linear.createdButUnavailable'
  | 'linear.updateFailed'
  | 'linear.commentFailed'
  | 'linear.projectCreateFailed'
  | 'linear.noApiKey'
  | 'linear.workspaceAuthExpired'
  | 'linear.projectNameRequired'
  | 'linear.projectIdRequired'
  | 'linear.projectNotFound'
  | 'linear.viewIdRequired'
  | 'linear.viewHasNoIssues'
  | 'linear.viewHasNoProjects'

export function taskProviderFailure(
  errorCode: TaskProviderErrorCode,
  error: string
): { ok: false; error: string; errorCode: TaskProviderErrorCode } {
  return { ok: false, error, errorCode }
}
