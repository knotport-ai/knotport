import { codexStructuredPermissionPolicy } from '../../../shared/agent-launch/permissions/codex-permission-policy'

/** The explicit request must match this input's current native policy before writing to Codex. */
export function matchesOrdinaryCodexTurnPolicy(
  mode: string | undefined,
  params: Record<string, unknown> | undefined
): boolean {
  if (mode !== 'full-access' && mode !== 'ask' && mode !== 'auto') {
    return false
  }
  const permission = codexStructuredPermissionPolicy(mode)
  const policy = params?.sandboxPolicy
  return Boolean(
    policy &&
    typeof policy === 'object' &&
    'type' in policy &&
    policy.type ===
      (mode === 'full-access'
        ? 'dangerFullAccess'
        : mode === 'ask'
          ? 'readOnly'
          : 'workspaceWrite') &&
    params?.approvalPolicy === permission.approvalPolicy &&
    params?.approvalsReviewer ===
      ('approvalsReviewer' in permission ? permission.approvalsReviewer : undefined)
  )
}
