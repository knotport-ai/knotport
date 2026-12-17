import { execFileSync } from 'node:child_process'
import { join, resolve } from 'node:path'
import { PassThrough } from 'node:stream'
import { createInterface } from 'node:readline'
import { ProviderRelayHost } from '../daemon/provider-relay/provider-relay-host'
import { codexRelayKeepFor } from '../codex/app-server/codex-app-server-relay'

// A real daemon child with a fixed launch environment. Only the model is scripted.
// Return just the operation results. Never echo the child environment or the RPC request.
const agent = String.raw`
const {createInterface} = require('node:readline')
const {createConnection} = require('node:net')
async function call(method,item){
  const socket = createConnection(process.env.KNOTPORT_AGENT_RPC_ENDPOINT)
  const reader = createInterface({ input: socket })
  socket.write(JSON.stringify({id: method, method, params:{item},
    authToken: process.env.KNOTPORT_AGENT_CAPABILITY_TOKEN})+'\n')
  for await (const line of reader) {
    const response = JSON.parse(line)
    socket.end()
    return response.ok ? response.result.item.status : response.error.code
  }
}
createInterface({input: process.stdin}).on('line',async line=>{
  const {method,item} = JSON.parse(line)
  if (method !== 'turn/start') return
  const before = await call('bots.items.show',item)
  const after = await call('bots.items.done',item)
  process.stdout.write(JSON.stringify({before,after})+'\n')
})
`

export function restartProvider(root: string, chat: string) {
  const owner = join(root, 'knotport-provider-exec')
  execFileSync(process.platform === 'darwin' ? 'clang' : 'cc', [
    '-std=c11',
    '-O2',
    resolve(__dirname, '../../../native/provider-exec/provider-exec.c'),
    '-o',
    owner
  ])
  const host = new ProviderRelayHost({
    runtimeDir: root,
    appVersion: null,
    entryPath: null,
    acceptsWork: () => true,
    onLiveCountChanged: () => {},
    log: () => {}
  })
  let relayId = ''
  let client = ''
  const writes: string[] = []
  const replies: unknown[] = []
  async function spawn(env: Record<string, string>, key: string) {
    const result = await host.spawn(
      {
        command: process.execPath,
        args: ['-e', agent],
        cwd: root,
        env,
        ownerExecutable: owner,
        exclusive: true
      },
      chat,
      undefined,
      'codex-app-server',
      codexRelayKeepFor(key)
    )
    if (!('relayId' in result)) {
      throw new Error('Provider launch failed')
    }
    relayId = result.relayId
    return relayId
  }
  async function attach(name: string) {
    client = name
    const socket = new PassThrough()
    createInterface({ input: socket }).on('line', (line) => {
      const frame = JSON.parse(line)
      if (frame.event === 'relayData') {
        replies.push(JSON.parse(frame.payload.line))
      }
    })
    return host.attach(client, { socket }, relayId, 0, undefined, true)
  }
  return {
    spawn,
    attach,
    writes,
    replies,
    detach: () => host.detach(client, relayId),
    close: () => host.close(relayId, undefined),
    turn: (item: string) => {
      writes.push(relayId)
      host.write(client, relayId, `${JSON.stringify({ method: 'turn/start', item })}\n`)
    },
    dispose: () => host.dispose()
  }
}
