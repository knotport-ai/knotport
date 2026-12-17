import { spawn } from 'node:child_process'
import { expect, it } from 'vitest'
import { reasonPreview, streamSession } from './evaluator-stream'

it('only previews the leading plain reply string, including split escaped characters', () => {
  expect(reasonPreview('{"reason":"A \\"test')).toBe('A "test')
  expect(reasonPreview('{"reason":"Hi","task":"private"}')).toBe('Hi')
  expect(reasonPreview('{"task":"private","reason":"Hi"}')).toBe('')
  expect(reasonPreview('{"reason":"incomplete\\u12')).toBe('')
})

it('delivers only assistant deltas across two requests on the same stream', async () => {
  const child = spawn(process.execPath, [
    '-e',
    `
    let count=0
    const emit=value=>console.log(JSON.stringify(value))
    require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
      const {event,message}=JSON.parse(line)
      if(event!=='user'||message.role!=='user')process.exit(1)
      const response='turn '+(++count)
      for (const step_type of ['user_input','thinking','agent_response']) {
        emit({event:'step_update',step_update:{step_type,text_delta:response}})
      }
      emit({event:'result',result:{status:'SUCCESS',response}})
    })
  `
  ])
  const session = streamSession(child, () => {}, 'antigravity')
  const shown: string[] = []
  try {
    for (const round of [1, 2]) {
      await expect(
        session.run('test', new AbortController().signal, (s) => shown.push(s))
      ).resolves.toBe(`turn ${round}`)
    }
    expect(shown).toEqual(['turn 1', 'turn 2'])
  } finally {
    session.close()
  }
})
