import { isPlainObject } from '../../agent-hooks/installation/configuration/hooks-json-read'

/** The host already read the login environment and prepended its guarded CLI shims. */
export function codexShellRequestParams(
  method: string,
  params: Record<string, unknown> | undefined,
  guardedPath: string | undefined
): Record<string, unknown> | undefined {
  if (!guardedPath || !['thread/start', 'thread/resume', 'thread/fork'].includes(method)) {
    return params
  }
  const config = isPlainObject(params?.config) ? params.config : {}
  return {
    ...params,
    config: {
      ...config,
      allow_login_shell: false,
      'shell_environment_policy.set.PATH': guardedPath
    }
  }
}
