import { useEffect, useLayoutEffect, useRef } from 'react'

const BAR_WIDTH = 3.5
const BAR_SPACING = 7
const SAMPLE_MS = 42
const HISTORY_SIZE = 64

/** Draw mic history directly into a device-pixel canvas. React only sees recorder phase and seconds. */
export function useLiveVoiceWaveform(
  live: boolean,
  readLevel: () => number | null,
  settledSamples: readonly number[],
  frozen = false
) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  useLayoutEffect(() => {
    if (frozen) {
      return
    }
    const canvas = canvasRef.current
    const context = canvas?.getContext('2d')
    if (!canvas || !context) {
      return
    }

    const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
    const history = new Float32Array(HISTORY_SIZE)
    let width = canvas.clientWidth
    let height = canvas.clientHeight
    let color = getComputedStyle(canvas).color
    let frame: number | undefined
    let previousTime: number | undefined
    let head = 0
    let offset = 0
    let smoothed = 0
    let warmupMs = 0
    let heardAudio = false

    const draw = (): void => {
      const dpr = window.devicePixelRatio || 1
      const pixelWidth = Math.round(width * dpr)
      const pixelHeight = Math.round(height * dpr)
      if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
        canvas.width = pixelWidth
        canvas.height = pixelHeight
      }
      context.setTransform(dpr, 0, 0, dpr, 0, 0)
      context.clearRect(0, 0, width, height)
      context.fillStyle = color
      context.beginPath()
      const count = Math.min(HISTORY_SIZE, Math.ceil(width / BAR_SPACING))
      const scroll = live && !motion.matches
      for (let age = 0; age < count; age += 1) {
        const x = width - BAR_WIDTH - age * BAR_SPACING - (scroll ? offset : 0)
        const settledIndex = Math.floor(((count - 1 - age) / count) * settledSamples.length)
        const level = scroll
          ? (history[(head - age + HISTORY_SIZE) % HISTORY_SIZE] ?? 0)
          : (settledSamples[settledIndex] ?? 0)
        const barHeight = BAR_WIDTH + level * (height - BAR_WIDTH - 2)
        context.roundRect(x, (height - barHeight) / 2, BAR_WIDTH, barHeight, BAR_WIDTH / 2)
      }
      context.fill()
    }

    const tick = (time: number): void => {
      const delta = Math.min(SAMPLE_MS * 2, time - (previousTime ?? time))
      previousTime = time
      const rms = readLevel()
      heardAudio ||= rms !== null
      warmupMs += delta
      const warmup = !heardAudio && warmupMs < 600 ? 0.11 * Math.sin((Math.PI * warmupMs) / 600) : 0
      const target = rms === null ? warmup : Math.min(1, Math.max(0, (rms - 0.009) * 5.8))
      const responseMs = target > smoothed ? 28 : 72
      smoothed += (target - smoothed) * (1 - Math.exp(-delta / responseMs))
      offset += (delta / SAMPLE_MS) * BAR_SPACING
      while (offset >= BAR_SPACING) {
        head = (head + 1) % HISTORY_SIZE
        history[head] = smoothed < 0.028 ? 0 : smoothed
        offset -= BAR_SPACING
      }
      draw()
      frame = window.requestAnimationFrame(tick)
    }

    const stopFrames = (): void => {
      if (frame !== undefined) {
        window.cancelAnimationFrame(frame)
        frame = undefined
      }
      previousTime = undefined
    }

    const syncMotion = (): void => {
      stopFrames()
      draw()
      if (live && !motion.matches) {
        frame = window.requestAnimationFrame(tick)
      }
    }

    const resize = new ResizeObserver(([entry]) => {
      if (entry) {
        width = entry.contentRect.width
        height = entry.contentRect.height
        draw()
      }
    })
    const theme = new MutationObserver(() => {
      color = getComputedStyle(canvas).color
      draw()
    })
    resize.observe(canvas)
    theme.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class', 'style']
    })
    motion.addEventListener('change', syncMotion)
    syncMotion()

    return () => {
      stopFrames()
      resize.disconnect()
      theme.disconnect()
      motion.removeEventListener('change', syncMotion)
    }
  }, [frozen, live, readLevel, settledSamples])

  useEffect(() => {
    const canvas = canvasRef.current
    return () => {
      if (canvas) {
        canvas.width = 0
        canvas.height = 0
      }
    }
  }, [])

  return canvasRef
}
