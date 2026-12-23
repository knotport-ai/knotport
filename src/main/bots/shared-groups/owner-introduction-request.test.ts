import { expect, it } from 'vitest'
import { isOwnerIntroductionRequest } from './owner-introduction-request'

it.each([
  '@Research Bot introduce me',
  'Hi! Could you introduce me to him?',
  'please introduce me to Ben',
  'Introduce me to @Ben Lee, please',
  'tell Ben a bit about me',
  'Tell them who I am.',
  'Write a short intro about me',
  'who is your owner?',
  "Who's your owner?",
  '@Research Bot 向他介绍一下我',
  '你好，可以向他介绍一下我吗？',
  '帮我做个自我介绍',
  '把我介绍给他',
  '你的主人是谁？',
  '跟大家介紹一下我',
  '私を紹介してください',
  'Preséntame a ella'
])('reads %j as the owner asking to be introduced', (text) => {
  expect(isOwnerIntroductionRequest(text, 'Ben Lee')).toBe(true)
})

it.each([
  '',
  'good morning',
  'what is on the agenda?',
  'Introduce me to Kubernetes',
  'introduce yourself',
  "Don't introduce me",
  'How should I introduce myself?',
  'Did he introduce me yesterday?',
  'He wrote "introduce me to him"',
  '> introduce me\nwhat does this mean?',
  'review the introduction section of my paper',
  '介绍一下你自己',
  '介绍一下我的项目',
  '介绍一下我们公司',
  '不要介绍我',
  '他说“介绍一下我”是什么意思？',
  '帮我介绍一下 Kubernetes'
])('leaves %j an ordinary message', (text) => {
  expect(isOwnerIntroductionRequest(text, 'Ben Lee')).toBe(false)
})
