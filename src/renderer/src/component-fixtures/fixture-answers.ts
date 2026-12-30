// Lets a browser test decide when, and with what, a fixture's fake host answers: the test sends the name
// of an answer as a `fixture-answer` event (`sendAnswer` in tests/component-fixtures/late-answers.ts).

/** Resolves with the next answer the test sends that is one of these. */
export function nextAnswer<Answer>(answers: Record<string, Answer | Error>): () => Promise<Answer> {
  return () =>
    new Promise((resolve, reject) => {
      const onAnswer = (event: Event): void => {
        const answer = event instanceof CustomEvent ? answers[String(event.detail)] : undefined
        if (answer === undefined) {
          return
        }
        window.removeEventListener('fixture-answer', onAnswer)
        if (answer instanceof Error) {
          reject(answer)
        } else {
          resolve(answer)
        }
      }
      window.addEventListener('fixture-answer', onAnswer)
    })
}
