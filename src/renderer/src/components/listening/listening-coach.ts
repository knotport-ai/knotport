import {
  listeningLimits,
  type ListeningBridge,
  type ListeningContext,
  type ListeningStage,
  type ListeningTip
} from '../../../../shared/speech/listening'
import type { ListeningUtterance } from '../../../../shared/speech/listening-protocol'

/** Only offer a local draft when the words support a specific suggestion. */
export function localPrompt(words: string): ListeningTip | null {
  // ASR can insert spaces between Chinese characters and vary apostrophes.
  const text = words
    .normalize('NFKC')
    .replace(/’/g, "'")
    .replace(/(\p{Script=Han})\s+(?=\p{Script=Han})/gu, '$1')
  if (/\.{2,}\s*$/.test(text)) {
    return null
  }
  // One ASR final can contain Mandarin followed by a full English request.
  const englishTail = text.split(/\p{Script=Han}/u).at(-1) ?? ''
  const chinese = englishTail !== text && (englishTail.match(/[a-z]+/gi)?.length ?? 0) < 4
  const topic = chinese
    ? /(?:跟|与|與|关于|關於)\s*([\p{L}\p{N} +.-]{1,60}?)\s*(?:相关|相關|有关|有關)?的(?:文章|论文|論文)/u
        .exec(text)?.[1]
        ?.trim()
    : /\b(?:articles?|papers?) (?:about|on|related to) ([\w +.-]{1,60}?)\s*[?.!]?$/i
        .exec(text)?.[1]
        ?.trim()
  if (topic && /\?|有没有|有沒有|查一下|找一下|\b(?:find|look up|do I have|have I)\b/i.test(text)) {
    return chinese
      ? { reason: '要查找相关文章吗？', draft: `帮我找出关于“${topic}”的文章，列出标题和出处。` }
      : {
          reason: 'Look up related articles?',
          draft: `Find articles about “${topic}” and list their titles and sources.`
        }
  }
  if (
    /\b(?:i|we)(?:'ll| will) (?:send|share|prepare|check|confirm|deliver|review|handle|take|write|schedule|finish)\b|\b(?:follow[ -]?up|action items?|after the meeting)\b|跟进|跟進|会后|會後|我来负责|我来处理/i.test(
      text
    )
  ) {
    if (chinese) {
      return {
        reason: '要整理会后的跟进事项吗？',
        draft: '谁负责跟进、需要交付什么、什么时候完成？',
        task: '请整理一份供我核对的待办清单，列出负责人、交付内容和截止时间，缺失的信息标为待确认。'
      }
    }
    return {
      reason: 'Confirm the follow-up details.',
      draft: 'Before we wrap, who owns it, what will they deliver and by when?',
      task: 'Draft a private action list for my review. Include owners, deliverables and deadlines. Mark missing details as open.'
    }
  }
  if (
    /\b(?:bugs?|issues?|errors?|crash(?:es|ed|ing)?|broken|blocked|fails?|failed|failing|fix|regression|doesn't work|not working)\b|修复|修復|故障|报错|報錯|崩溃|闪退|出问题|有问题|没反应|不工作/i.test(
      text
    )
  ) {
    if (chinese) {
      return {
        reason: '可以先确认问题的复现条件。',
        draft: '怎样才能复现这个问题？修复后应该看到什么结果？'
      }
    }
    return {
      reason: 'Check how to reproduce the problem.',
      draft: 'How can we reproduce it, and what would a successful fix look like?'
    }
  }
  if (
    /\b(?:roll[ -]?back|deploy(?:ment|ing)?|rollout|launch(?:ing)?)\b|上线|上線|回滚|部署/i.test(
      text
    )
  ) {
    if (chinese) {
      return {
        reason: '上线前可以先明确回滚条件。',
        draft: '出现哪些情况需要回滚？由谁来决定？'
      }
    }
    return {
      reason: 'The discussion touched on rollout risk.',
      draft: 'Which signal would trigger a rollback, and who makes the call?'
    }
  }
  if (
    /\b(?:decid(?:e|ed|ing)|decisions?|trade[ -]?offs?|options?|agreed|go with|choose)\b|决定|決定|定下来|选哪个|取舍|就这么定/i.test(
      text
    )
  ) {
    if (chinese) {
      return {
        reason: '可以先明确选择标准。',
        draft: '我们更倾向于哪个方案？最看重什么？'
      }
    }
    return {
      reason: 'There is a choice on the table.',
      draft: 'Which option do we prefer, and what matters most in that choice?'
    }
  }
  if (/\b(?:remind(?:er| me| us)|don't forget|remember to)\b|提醒|别忘|別忘|记得/i.test(text)) {
    if (chinese) {
      return {
        reason: '提醒对象和时间需要确认。',
        draft: '要提醒谁？什么时候提醒最合适？'
      }
    }
    return {
      reason: 'Someone mentioned a reminder.',
      draft: 'Who needs the reminder, and when would it be most useful?'
    }
  }
  if (
    /\b(?:deadlines?|due|asap|soon|later|today|tomorrow|tonight|next week|by (?:end of|monday|tuesday|wednesday|thursday|friday|saturday|sunday|noon|eod))\b|截止|到期|待会|待會|一会儿|今天|明天|后天|下周|下週|今晚|尽快/i.test(
      text
    )
  ) {
    if (chinese) {
      return {
        reason: '可以先确认交付时间。',
        draft: '到时需要准备好什么？什么时候检查进度？'
      }
    }
    return {
      reason: 'The discussion touched on timing.',
      draft: 'What needs to be ready by then, and when should we check progress?'
    }
  }
  if (
    /\b(?:(?:we|i|you) (?:should|need to|have to|must|will)|(?:we|i)'ll|let'?s|please|can you|could you|confirm|make sure|take care of)\b|帮我|幫我|需要|应该|我们得|我们要|咱们|确认|確認|负责|安排一下/i.test(
      text
    )
  ) {
    if (chinese) {
      return {
        reason: '可以先确认下一步的交付内容。',
        draft: '第一步需要完成什么？怎样算完成？'
      }
    }
    return {
      reason: 'Clarify the next step.',
      draft: 'What should the first step deliver, and how will we check it’s done?'
    }
  }
  return null
}

type Entry = ListeningContext['transcript'][number]

/** The unseen queue is independent of the bounded context sent with each batch. */
export function createCoach(
  run: string,
  model: string | null,
  bridge: Pick<ListeningBridge, 'suggest' | 'cancel'>,
  emit: (tip: ListeningTip, targetId?: string) => boolean | void,
  stage: (value: ListeningStage) => void,
  history: () => Pick<ListeningContext, 'suggestions' | 'userMessages'> = () => ({
    suggestions: [],
    userMessages: []
  })
) {
  const pending: { entry: Entry; heard: number }[] = []
  let recent: Entry[] = []
  const topics = new Map<string, number>()
  let disposed = false
  let busy = false
  let canceled = false
  const retryable: typeof pending = []
  let timer: ReturnType<typeof setTimeout> | undefined
  let delayed: ReturnType<typeof setTimeout> | undefined

  function offer(tip: ListeningTip, room: boolean, targetId?: string): ListeningStage {
    const now = Date.now()
    for (const [key, until] of topics) {
      if (until <= now) {
        topics.delete(key)
      }
    }
    const topic = (tip.topic || tip.draft || tip.reason).trim().toLowerCase()
    if (!tip.direct && !targetId && topics.has(topic)) {
      return 'skip'
    }
    const safe = { ...tip }
    if (room && !safe.resonance) {
      delete safe.task
    }
    const appended = targetId ? emit(safe, targetId) : emit(safe)
    if (appended === false) {
      return 'superseded'
    }
    if (!tip.direct) {
      topics.set(topic, now + 30000)
    }
    return 'accepted'
  }

  async function flush(): Promise<void> {
    if (disposed || busy || !model || !pending.length) {
      return
    }
    clearTimeout(timer)
    timer = undefined
    busy = true
    canceled = false
    const batch = pending.splice(0, listeningLimits.finals)
    const entries = batch.map(({ entry }) => entry)
    recent = recent.filter((entry) => Date.now() - entry.timestamp <= listeningLimits.windowMs)
    const transcript = [...recent, ...entries].slice(-listeningLimits.finals)
    const context = {
      ...history(),
      transcript,
      newCount: entries.length,
      canCreate: true,
      queueMs: Math.max(0, Math.round(performance.now() - batch[0]!.heard))
    }
    stage('evaluating')
    delayed = setTimeout(() => stage('delayed'), 2000)
    let result: ListeningStage = 'unavailable'
    try {
      const decision = await bridge.suggest(run, model, context)
      if (disposed || canceled) {
        return
      }
      if (decision.action === 'create' || decision.action === 'update') {
        const last = context.suggestions.at(-1)
        const room = transcript.some((entry) => entry.source === 'room-mic')
        result =
          decision.action === 'update' && (!last?.editable || last.id !== decision.targetId)
            ? 'superseded'
            : offer(
                decision.tip,
                room,
                decision.action === 'update' ? decision.targetId : undefined
              )
      } else {
        result = decision.action
      }
    } catch {
      result = 'unavailable'
    } finally {
      clearTimeout(delayed)
      busy = false
      if (!disposed) {
        if (canceled) {
          result = 'canceled'
        }
        if (result === 'unavailable' || result === 'timeout') {
          retryable.push(...batch)
        }
        if (result !== 'canceled') {
          recent = transcript
        }
        stage(retryable.length && result !== 'timeout' ? 'unavailable' : result)
        if (pending.length) {
          void flush()
        }
      }
    }
  }

  return {
    hear(
      text: string,
      speaker: ListeningUtterance['speaker'] | 'room-mic' = 'remote',
      evidence?: ListeningUtterance['evidence']
    ): void {
      if (disposed || !text.trim() || evidence?.echo) {
        return
      }
      if (!model) {
        const tip = localPrompt(text)
        if (tip) {
          stage(offer(tip, speaker === 'room-mic' || speaker === 'unassigned'))
        }
        return
      }
      if (speaker === 'unassigned') {
        return
      }
      const entry: Entry = {
        timestamp: Date.now(),
        source: speaker,
        text: text.trim().slice(-listeningLimits.text)
      }
      if (evidence) {
        entry.evidence = evidence
        if (evidence.overlapFraction > 0) {
          entry.uncertain = true
        }
      }
      pending.push({ entry, heard: performance.now() })
      if (!busy && !timer) {
        stage('heard')
        timer = setTimeout(() => void flush(), 100)
      }
    },
    retry() {
      if (!busy && retryable.length) {
        const retried = new Set(retryable.map(({ entry }) => entry))
        recent = recent.filter((entry) => !retried.has(entry))
        pending.unshift(...retryable.splice(0))
        void flush()
      }
    },
    cancel() {
      if (disposed || !busy || canceled) {
        return
      }
      canceled = true
      clearTimeout(delayed)
      stage('canceled')
      void bridge.cancel(run).catch(() => undefined)
    },
    dispose() {
      disposed = true
      pending.length = 0
      retryable.length = 0
      recent = []
      clearTimeout(timer)
      clearTimeout(delayed)
      if (busy && !canceled) {
        void bridge.cancel(run).catch(() => undefined)
      }
    }
  }
}
