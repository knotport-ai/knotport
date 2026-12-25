import { defineConfig } from 'vitest/config'

// Real agent CLIs answering the kp-ui benchmark; never part of the unit run. Knobs:
// KP_UI_BENCH_AGENTS (claude,codex,gemini; any not on PATH is skipped), KP_UI_BENCH_ONLY (prompt ids),
// KP_UI_BENCH_OUT (report folder; raw replies beside it), KP_UI_BENCH_TIMEOUT_MS (per answer),
// KP_UI_BENCH_CONCURRENCY, KP_UI_BENCH_MIN_PASS_RATE (0 to 1), KP_UI_BENCH_GALLERY=0 (no screenshots),
// KP_UI_BENCH_MODEL_CLAUDE / _CODEX / _GEMINI (pin a model), and KP_UI_BENCH_REPLAY=1, which answers
// with the reference blocks and asks no agent.
export default defineConfig({
  test: {
    include: ['src/cli/kp-ui-benchmark-eval/*.eval.ts'],
    environment: 'node',
    fileParallelism: false,
    retry: 0
  }
})
