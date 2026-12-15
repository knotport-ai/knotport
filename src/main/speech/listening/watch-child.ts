import type { ChildProcess } from 'node:child_process'

export function watchListeningChild(
  child: ChildProcess,
  role: 'speech' | 'capture',
  unexpected: () => void
) {
  let stopping = false
  let failed = false
  let stderr = ''
  const fail = (): void => {
    if (!stopping && !failed) {
      failed = true
      unexpected()
    }
  }
  if (role === 'speech') {
    child.stderr?.setEncoding('utf8').on('data', (chunk: string) => {
      stderr = (stderr + chunk).slice(-2048)
    })
  }
  // close follows exit and stdio drainage, including spawn failures with no pid.
  const closed = new Promise<void>((resolve) => {
    child.once('close', (code, signal) => {
      resolve()
      fail()
      if (role === 'speech' && failed) {
        console.error('[listening] Local speech exited unexpectedly', { code, signal, stderr })
      }
    })
  })
  child.on('error', fail)
  child.stderr?.on('error', fail)
  child.stdout?.on('error', fail)
  return {
    child,
    fail,
    async stop(): Promise<void> {
      stopping = true
      if (child.exitCode === null && child.signalCode === null) {
        if (role === 'capture') {
          child.kill('SIGTERM')
        } else if (child.connected) {
          child.send({ kind: 'stop' })
        }
      }
      const force = setTimeout(() => child.kill('SIGKILL'), role === 'speech' ? 1500 : 500)
      await closed
      clearTimeout(force)
    }
  }
}
