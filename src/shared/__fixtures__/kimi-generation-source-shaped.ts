export const syntheticKimiAnswer = [
  { role: 'meta', type: 'system', version: 'fixture' },
  { role: 'assistant', content: 'I will inspect the sample.' },
  {
    role: 'assistant',
    tool_calls: [
      {
        type: 'function',
        id: 'fixture-tool',
        function: { name: 'ReadExample', arguments: '{"file":"example.txt"}' }
      }
    ]
  },
  { role: 'tool', tool_call_id: 'fixture-tool', content: 'Example file contents' },
  { role: 'assistant', content: '{"title":"Review the example"}' },
  { role: 'meta', type: 'session', session_id: 'fixture-session' }
]
  .map((record) => JSON.stringify(record))
  .join('\n')

export const syntheticKimiOccupied = [
  { role: 'meta', type: 'system', version: 'fixture' },
  { type: 'error', code: 'session.occupied', message: 'The synthetic session is occupied.' }
]
  .map((record) => JSON.stringify(record))
  .join('\n')

export function sourceShapedKimiOutput(content?: string): string {
  return content === undefined
    ? syntheticKimiAnswer.split('\n').slice(0, 4).join('\n')
    : JSON.stringify({ role: 'assistant', content })
}
