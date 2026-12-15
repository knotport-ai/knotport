import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const exec = promisify(execFile)
let activeTurn
const send = (value) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...value })}\n`)
import { createInterface } from 'node:readline'

let config
const lines = createInterface({ input: process.stdin })
for await (const line of lines) {
  const { id, method, params } = JSON.parse(line)
  if (id === undefined) {
    continue
  }
  let result = {}
  if (method === 'thread/start' || method === 'thread/resume') {
    config = params.config
  } else if (method === 'turn/start') {
    activeTurn = { id: `${params.clientUserMessageId}-turn`, status: 'inProgress' }
    result = { turn: activeTurn }
    send({ method: 'turn/started', params: { threadId: params.threadId, turn: activeTurn } })
  } else if (method === 'fixture/end-turn') {
    send({
      method: 'turn/completed',
      params: { threadId: params.threadId, turn: { ...activeTurn, status: 'completed' } }
    })
  } else if (method === 'fixture/exec') {
    const path = config?.['shell_environment_policy.set.PATH'] ?? process.env.PATH
    void exec('/bin/zsh', [config?.allow_login_shell === false ? '-c' : '-lc', params.script], {
      encoding: 'utf8',
      env: { ...process.env, PATH: path }
    }).then(
      ({ stdout }) => send({ id, result: { code: 0, stdout } }),
      (error) => send({ id, result: { code: error.code, stderr: error.stderr } })
    )
    continue
  }
  send({ id, result })
}
