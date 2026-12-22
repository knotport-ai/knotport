import { relative } from 'node:path'
import { runProcess } from '@knotport/process-host'

/** Whether git would share the file; null outside a repository, or where git can't say. */
async function gitStanding(
  projectPath: string,
  file: string
): Promise<'tracked' | 'ignored' | 'unignored' | null> {
  const exitCode = async (...args: string[]): Promise<number | null> => {
    try {
      const { code } = await runProcess({
        program: 'git',
        args: ['-C', projectPath, ...args, '--', relative(projectPath, file)],
        timeoutMs: 10_000
      })
      return code
    } catch {
      return null
    }
  }
  if ((await exitCode('ls-files', '--error-unmatch')) === 0) {
    return 'tracked'
  }
  const ignored = await exitCode('check-ignore', '-q')
  return ignored === 0 ? 'ignored' : ignored === 1 ? 'unignored' : null
}

/** What to know about a client token in a file that a folder's other users can get. */
export async function projectFileWarning(projectPath: string, file: string): Promise<string> {
  const warning = `Warning: ${file} belongs to this project, and Knotport's entry in it holds a client token. Don't commit or share that file.`
  switch (await gitStanding(projectPath, file)) {
    case 'tracked':
      return `${warning} Git already tracks it, so your next commit could include the token.`
    case 'unignored':
      return `${warning} Git doesn't ignore it: add it to .gitignore first.`
    case 'ignored':
    case null:
      return warning
  }
}
