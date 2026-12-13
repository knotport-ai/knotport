import { runProcess } from '@knotport/process-host'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { readInjectedAgentRpcEndpoint } from '../shared/security/agent-capability-env'
import {
  GITHUB_BROKER_METHOD,
  GITHUB_BROKER_REPOSITORY_ENV,
  GITHUB_BROKER_TOKEN_ENV,
  githubBrokerRepository
} from '../shared/security/github-broker-contract'
import {
  githubChecksExitCode,
  githubOutputField,
  selectGithubOutput
} from '../shared/security/github-broker-output'
import { sendRequest } from './runtime/connection/transport'

type Result = { data: unknown; format?: 'status' | 'url' | 'text' }

async function parseArgs(argv: string[], cwd: string) {
  const command = argv[0] === 'api' ? 'api' : argv.slice(0, 2).join(' ')
  const args = argv.slice(command === 'api' ? 1 : 2)
  const forwarded: string[] = []
  let jq: string | undefined
  let json: string | undefined
  for (let index = 0; index < args.length; index++) {
    const raw = args[index]!
    const equals = raw.indexOf('=')
    const option = equals > 0 ? raw.slice(0, equals) : raw
    if (command === 'api' && (option === '-F' || option === '--field')) {
      const value = equals > 0 ? raw.slice(equals + 1) : args[++index]
      if (!value) {
        throw new Error(`Missing value for ${option}`)
      }
      const file = /^([\w-]+)=@(.+)$/.exec(value)
      if (file) {
        const contents = await readFile(
          file[2] === '-' ? '/dev/stdin' : resolve(cwd, file[2]!),
          'utf8'
        )
        forwarded.push(`--raw-field=${file[1]}=${contents}`)
      } else {
        forwarded.push(`--field=${value}`)
      }
      continue
    }
    const bodyFile = command !== 'api' && (option === '--body-file' || option === '-F')
    const inputFile = command === 'api' && option === '--input'
    if (!bodyFile && !inputFile && !['--jq', '-q', '--json'].includes(option)) {
      forwarded.push(raw)
      continue
    }
    const value = equals > 0 ? raw.slice(equals + 1) : args[++index]
    if (!value) {
      throw new Error(`Missing value for ${option}`)
    }
    if (option === '--json') {
      json = value
    } else if (option === '--jq' || option === '-q') {
      jq = value
    } else {
      const body = await readFile(value === '-' ? '/dev/stdin' : resolve(cwd, value), 'utf8')
      forwarded.push(`${inputFile ? '--input' : '--body'}=${body}`)
    }
  }
  let branch: string | undefined
  const needsPrHead =
    command === 'pr create' && !forwarded.some((arg) => /^(?:--head|-H)(?:=|$)/.test(arg))
  const needsWorkflowRef =
    command === 'workflow run' && !forwarded.some((arg) => /^(?:--ref|-r)(?:=|$)/.test(arg))
  if (needsPrHead || needsWorkflowRef) {
    const result = await runProcess({
      program: 'git',
      args: ['symbolic-ref', '--short', 'HEAD'],
      cwd,
      timeoutMs: 5000
    })
    if (result.code === 0) {
      branch = result.stdout.toString().trim()
    }
  }
  return { request: { command, args: forwarded, branch }, jq, json }
}

async function cloneRepository(argv: string[], cwd: string): Promise<void> {
  const [raw, directory, separator, ...gitArgs] = argv
  const enrolled = process.env[GITHUB_BROKER_REPOSITORY_ENV]
  const repository = githubBrokerRepository(
    raw?.replace(/^https:\/\/github\.com\//i, '').replace(/\.git$/, '')
  )
  if (!enrolled || !repository || repository !== githubBrokerRepository(enrolled)) {
    throw new Error('GitHub clone requires the enrolled repository')
  }
  if (directory?.startsWith('-') && directory !== '--') {
    throw new Error('Git clone options must follow -- when using gh repo clone')
  }
  if (directory && directory !== '--' && separator && separator !== '--') {
    throw new Error('Git clone options must follow -- when using gh repo clone')
  }
  const extraOptions = directory === '--' && separator ? [separator, ...gitArgs] : gitArgs
  const destination = directory && directory !== '--' ? [directory] : []
  const result = await runProcess({
    program: 'git',
    args: ['clone', ...extraOptions, '--', `https://github.com/${enrolled}.git`, ...destination],
    cwd,
    timeoutMs: 120_000
  })
  process.stdout.write(result.stdout)
  process.stderr.write(result.stderr)
  process.exitCode = result.code ?? 1
}

export async function runGithubBrokerCli(argv: string[], cwd: string): Promise<void> {
  try {
    const endpoint = readInjectedAgentRpcEndpoint()
    const authToken = process.env[GITHUB_BROKER_TOKEN_ENV]
    if (!endpoint || !authToken) {
      throw new Error('GitHub requires an owner workspace session')
    }
    if (argv[0] === 'repo' && argv[1] === 'clone') {
      await cloneRepository(argv.slice(2), cwd)
      return
    }
    const { request, jq, json } = await parseArgs(argv, cwd)
    const response = await sendRequest<Result>(
      {
        runtimeId: '',
        pid: 0,
        startedAt: 0,
        authToken,
        transports: [{ kind: 'unix', endpoint }]
      },
      GITHUB_BROKER_METHOD,
      request,
      20_000,
      undefined,
      undefined,
      { agentCapabilityToken: authToken }
    )
    if (!response.ok) {
      throw new Error(response.error.message)
    }
    const { data, format } = response.result
    if (json || jq) {
      const selected = json ? selectGithubOutput(data, json) : data
      if (jq) {
        const result = await runProcess({
          program: 'jq',
          args: ['-r', '--', jq],
          input: JSON.stringify(selected),
          cwd,
          timeoutMs: 5000
        })
        if (result.code !== 0) {
          throw new Error('GitHub output filtering failed')
        }
        process.stdout.write(result.stdout)
      } else {
        console.log(JSON.stringify(selected))
      }
    } else if (format === 'status') {
      console.log(
        `Logged in to github.com account ${String(githubOutputField(data, 'login') ?? '(unknown)')}`
      )
    } else if (format === 'url') {
      console.log(String(githubOutputField(data, 'url') ?? 'GitHub operation completed'))
    } else if (format === 'text' && typeof data === 'string') {
      process.stdout.write(data)
    } else {
      console.log(JSON.stringify(data, null, 2))
    }
    if (Array.isArray(githubOutputField(data, 'errors'))) {
      process.exitCode = 1
    }
    if (request.command === 'pr checks') {
      const exitCode = githubChecksExitCode(data)
      if (exitCode) {
        process.exitCode = exitCode
      }
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'The GitHub broker request failed')
    process.exitCode = 1
  }
}
