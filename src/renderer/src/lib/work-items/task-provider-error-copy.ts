import type { TaskProviderErrorCode } from '../../../../shared/work-items/task-provider-failure'
import { translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'
import { displayIpcErrorMessage } from '../../runtime/errors/ipc-error'

const COPY: Record<TaskProviderErrorCode, () => string> = {
  'linear.issuesLoadFailed': () =>
    translate('taskProviders.linear.issuesLoadFailed', 'Failed to load Linear issues.'),
  'linear.notConnected': () =>
    translate('taskProviders.errors.linear.notConnected', 'Not connected to Linear'),
  'linear.createFailed': () =>
    translate('taskProviders.errors.linear.createFailed', 'Linear create failed'),
  'linear.createdButUnavailable': () =>
    translate(
      'taskProviders.errors.linear.createdButUnavailable',
      'Issue was created but could not be retrieved'
    ),
  'linear.updateFailed': () =>
    translate('taskProviders.errors.linear.updateFailed', 'Linear update failed'),
  'linear.commentFailed': () =>
    translate('taskProviders.errors.linear.commentFailed', 'Failed to create comment'),
  'linear.projectCreateFailed': () =>
    translate('taskProviders.errors.linear.projectCreateFailed', 'Linear project create failed'),
  'linear.noApiKey': () => translate('taskProviders.errors.linear.noApiKey', 'No API key stored.'),
  'linear.workspaceAuthExpired': () =>
    translate(
      'taskProviders.errors.linear.workspaceAuthExpired',
      'Linear authentication expired for this workspace.'
    ),
  'linear.projectNameRequired': () =>
    translate('taskProviders.errors.linear.projectNameRequired', 'Project name is required'),
  'linear.projectIdRequired': () =>
    translate('taskProviders.errors.linear.projectIdRequired', 'Project ID is required'),
  'linear.projectNotFound': () =>
    translate('taskProviders.errors.linear.projectNotFound', 'Project was not found'),
  'linear.viewIdRequired': () =>
    translate('taskProviders.errors.linear.viewIdRequired', 'Custom view ID is required'),
  'linear.viewHasNoIssues': () =>
    translate('taskProviders.errors.linear.viewHasNoIssues', 'Custom view does not contain issues'),
  'linear.viewHasNoProjects': () =>
    translate(
      'taskProviders.errors.linear.viewHasNoProjects',
      'Custom view does not contain projects'
    )
}

const LEGACY_CODES: Record<string, TaskProviderErrorCode> = {
  'Failed to load Linear issues.': 'linear.issuesLoadFailed',
  'Not connected to Linear': 'linear.notConnected',
  'Linear create failed': 'linear.createFailed',
  'Issue was created but could not be retrieved': 'linear.createdButUnavailable',
  'Linear update failed': 'linear.updateFailed',
  'Failed to create comment': 'linear.commentFailed',
  'Linear project create failed': 'linear.projectCreateFailed',
  'No API key stored.': 'linear.noApiKey',
  'Linear authentication expired for this workspace.': 'linear.workspaceAuthExpired',
  'Project name is required': 'linear.projectNameRequired',
  'Project ID is required': 'linear.projectIdRequired',
  'Project was not found': 'linear.projectNotFound',
  'Custom view ID is required': 'linear.viewIdRequired',
  'Custom view does not contain issues': 'linear.viewHasNoIssues',
  'Custom view does not contain projects': 'linear.viewHasNoProjects'
}

function isTaskProviderErrorCode(code: unknown): code is TaskProviderErrorCode {
  return typeof code === 'string' && Object.hasOwn(COPY, code)
}

export function taskProviderErrorText(error: unknown, errorCode?: unknown, t?: Translate): string {
  const raw = typeof error === 'string' ? error : ''
  const message = displayIpcErrorMessage(raw, t) ?? raw
  const code = isTaskProviderErrorCode(errorCode)
    ? errorCode
    : Object.hasOwn(LEGACY_CODES, message)
      ? LEGACY_CODES[message]
      : undefined
  return code === undefined ? raw : COPY[code]()
}

export function taskProviderErrorMessage(result: { error?: unknown; errorCode?: unknown }): string {
  return taskProviderErrorText(result.error, result.errorCode)
}
