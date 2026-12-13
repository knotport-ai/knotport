import { posix, win32 } from 'node:path'
import { parseWslUncPath } from '../../../../shared/file-access/wsl-paths'
import { mergeCommandEnvironment } from '../../../../shared/shell/launch/command-environment'
import { codeHostReadExecutionScope } from '../../../source-control/code-host-read-execution-scope'
import type { GitHubRepoExecOptions } from '../../repositories/github-api-repository'

/** Strip repo-specific cwd when gh config paths are absolute so cross-repo GraphQL searches batch and share cache. */
export function workItemSearchBatchScope(
  options: GitHubRepoExecOptions,
  environment: NodeJS.ProcessEnv = options.env ?? process.env
): string {
  const { cwd, signal: _signal, timeout: _timeout, ...rest } = options
  const wslDistro = options.wslDistro ?? (cwd ? parseWslUncPath(cwd)?.distro : undefined)
  const configPaths = wslDistro || process.platform !== 'win32' ? posix : win32
  const configEnvironment =
    configPaths === win32 ? mergeCommandEnvironment(environment, {}, 'win32') : environment
  const configDir =
    configEnvironment?.GH_CONFIG_DIR ||
    configEnvironment?.XDG_CONFIG_HOME ||
    (configPaths === win32
      ? configEnvironment?.APPDATA || configEnvironment?.USERPROFILE
      : configEnvironment?.HOME)
  const configNeedsCwd =
    !configDir ||
    !configPaths.isAbsolute(configDir) ||
    (configPaths === win32 && configPaths.parse(configDir).root.length === 1)
  return codeHostReadExecutionScope(
    {
      ...rest,
      ...(wslDistro ? { wslDistro } : {}),
      ...(configNeedsCwd && cwd ? { cwd } : {})
    },
    environment
  )
}
