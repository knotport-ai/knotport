import http from 'node:http'

function buildWavToneBuffer(durationSeconds = 2, sampleRate = 8000, freq = 440) {
  const numSamples = durationSeconds * sampleRate
  const dataSize = numSamples * 2
  const buf = Buffer.alloc(44 + dataSize)
  buf.write('RIFF', 0)
  buf.writeUInt32LE(36 + dataSize, 4)
  buf.write('WAVE', 8)
  buf.write('fmt ', 12)
  buf.writeUInt32LE(16, 16)
  buf.writeUInt16LE(1, 20)
  buf.writeUInt16LE(1, 22)
  buf.writeUInt32LE(sampleRate, 24)
  buf.writeUInt32LE(sampleRate * 2, 28)
  buf.writeUInt16LE(2, 32)
  buf.writeUInt16LE(16, 34)
  buf.write('data', 36)
  buf.writeUInt32LE(dataSize, 40)
  for (let i = 0; i < numSamples; i += 1) {
    const sample = Math.round(Math.sin((2 * Math.PI * freq * i) / sampleRate) * 6000)
    buf.writeInt16LE(sample, 44 + i * 2)
  }
  return buf
}

const WAV_TONE = buildWavToneBuffer()

const FAVICON_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="8" fill="#2563eb"/><circle cx="16" cy="16" r="7" fill="#fff"/></svg>'
const FAVICON_DATA_URL = `data:image/svg+xml,${encodeURIComponent(FAVICON_SVG)}`

function heavyPageScript(seed = 1) {
  return `
    (function () {
      const root = document.getElementById('heavy-nodes');
      if (root) {
        const frag = document.createDocumentFragment();
        for (let i = 0; i < 30000; i++) {
          const el = document.createElement('span');
          el.className = 'n';
          el.textContent = (i & 7) === 0 ? 'x' : '';
          frag.appendChild(el);
        }
        root.appendChild(frag);
      }
      // Touch every 4 KiB page so the OS commits physical memory rather than zero-page CoW.
      const buf = new Uint8Array(32 * 1024 * 1024);
      for (let i = 0; i < buf.length; i += 4096) {
        buf[i] = ((i >>> 12) + ${seed}) & 255;
      }
      window.__retainedMemory = buf;
      const canvas = document.createElement('canvas');
      canvas.width = 2048;
      canvas.height = 2048;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = 'rgb(' + ((${seed} * 37) % 255) + ', 96, 164)';
        ctx.fillRect(0, 0, 2048, 2048);
        ctx.fillStyle = '#ffffff';
        for (let y = 0; y < 2048; y += 64) {
          ctx.fillRect(0, y, 2048, 4);
        }
      }
      window.__retainedCanvas = canvas;
      window.__fixtureReady = true;
    })();
  `
}

function renderHtml(title, body, script = '') {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>${title}</title>
  <link rel="icon" type="image/svg+xml" href="${FAVICON_DATA_URL}" />
  <style>
    body { margin: 0; font-family: system-ui, sans-serif; background: #f8fafc; color: #0f172a; }
    .n { display: inline-block; width: 2px; height: 2px; }
  </style>
</head>
<body>
${body}
${script ? `<script>${script}</script>` : ''}
</body>
</html>`
}

/** Deterministic local multi-origin fixture server (`http://pN.localhost:<port>`). */
export async function startFixturePagesServer() {
  const activeTimers = new Set()
  const server = http.createServer((req, res) => {
    const parsed = new URL(req.url || '/', 'http://127.0.0.1')
    const pathname = parsed.pathname
    const seed = Number(parsed.searchParams.get('seed') || '1') || 1

    if (pathname === '/favicon.svg') {
      res.writeHead(200, {
        'Content-Type': 'image/svg+xml',
        'Cache-Control': 'public, max-age=3600'
      })
      res.end(FAVICON_SVG)
      return
    }

    if (pathname === '/tone.wav') {
      res.writeHead(200, { 'Content-Type': 'audio/wav', 'Content-Length': WAV_TONE.length })
      res.end(WAV_TONE)
      return
    }

    if (pathname === '/heavy') {
      const label = parsed.searchParams.get('label') || `Heavy Tab ${seed}`
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      res.end(
        renderHtml(
          label,
          `<main><h1>${label}</h1><div id="heavy-nodes"></div></main>`,
          heavyPageScript(seed)
        )
      )
      return
    }

    if (pathname === '/scroll-start') {
      const target = `/scroll?seed=${seed}&step=2`
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      res.end(
        renderHtml(
          'Scroll History Start',
          `<main><h1>Scroll History Start</h1><a id="next-link" href="${target}">Next</a></main>`
        )
      )
      return
    }

    if (pathname === '/scroll') {
      const targetY = Number(parsed.searchParams.get('y') || '7345') || 7345
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      res.end(
        renderHtml(
          'Scroll Fixture Page',
          `<main style="height:20000px;position:relative">
            <h1>Scroll Fixture</h1>
            <div id="marker" style="position:absolute;top:${targetY}px;left:16px">Target Y=${targetY}</div>
            <div id="heavy-nodes"></div>
          </main>`,
          heavyPageScript(seed)
        )
      )
      return
    }

    if (pathname === '/audio') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      res.end(
        renderHtml(
          'Audio Fixture Tab',
          `<main><h1>Audio Fixture</h1><audio id="player" src="/tone.wav" loop autoplay></audio></main>`,
          `
            const player = document.getElementById('player');
            if (player) {
              player.volume = 0.05;
              player.play().catch(() => {});
            }
            try {
              const ctx = new (window.AudioContext || window.webkitAudioContext)();
              const osc = ctx.createOscillator();
              const gain = ctx.createGain();
              gain.gain.value = 0.01;
              osc.connect(gain);
              gain.connect(ctx.destination);
              osc.start();
              window.__audioCtx = ctx;
            } catch {}
            window.__fixtureReady = true;
          `
        )
      )
      return
    }

    if (pathname === '/form') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      res.end(
        renderHtml(
          'Form Draft Fixture',
          `<main><h1>Form Draft</h1><textarea id="draft" rows="4" cols="40"></textarea></main>`,
          `
            setTimeout(() => {
              const el = document.getElementById('draft');
              if (el) {
                el.value = 'Unsaved user draft content';
                el.dispatchEvent(new Event('input', { bubbles: true }));
              }
              window.__fixtureReady = true;
            }, 300);
          `
        )
      )
      return
    }

    if (pathname === '/post') {
      if (req.method === 'POST') {
        req.resume()
        req.on('end', () => {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
          res.end(
            renderHtml(
              'POST Result',
              '<main><h1>POST Completed</h1></main>',
              'window.__fixtureReady = true;'
            )
          )
        })
        return
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      res.end(
        renderHtml(
          'POST Trigger',
          `<form id="f" method="POST" action="/post"><input name="k" value="v" /></form>`,
          `setTimeout(() => document.getElementById('f')?.submit(), 150);`
        )
      )
      return
    }

    if (pathname === '/iframe') {
      const hostPort = req.headers.host?.split(':')[1] || ''
      const childUrl = `http://child-${seed}.localhost:${hostPort}/child`
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      res.end(
        renderHtml(
          'Iframe Fixture',
          `<main><h1>Iframe Host</h1><iframe src="${childUrl}" width="200" height="80"></iframe></main>`,
          'window.__fixtureReady = true;'
        )
      )
      return
    }

    if (pathname === '/child') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      res.end(renderHtml('Child Frame', '<p>Child Frame</p>'))
      return
    }

    if (pathname === '/spa') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      res.end(
        renderHtml(
          'SPA Timer Fixture',
          '<main><h1>SPA Timer</h1><div id="ticks">0</div></main>',
          `
            let ticks = 0;
            setInterval(() => { ticks += 1; }, 50);
            function frame() { requestAnimationFrame(frame); }
            requestAnimationFrame(frame);
            window.__fixtureReady = true;
          `
        )
      )
      return
    }

    if (pathname === '/download') {
      res.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'Content-Disposition': 'attachment; filename="slow-fixture.bin"'
      })
      let chunks = 0
      const interval = setInterval(() => {
        if (res.writableEnded || chunks >= 120) {
          clearInterval(interval)
          activeTimers.delete(interval)
          if (!res.writableEnded) {
            res.end()
          }
          return
        }
        chunks += 1
        res.write(Buffer.alloc(1024, 65))
      }, 1000)
      activeTimers.add(interval)
      req.on('close', () => {
        clearInterval(interval)
        activeTimers.delete(interval)
      })
      return
    }

    res.writeHead(404, { 'Content-Type': 'text/plain' })
    res.end('Not found')
  })

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  const port = typeof address === 'object' && address ? address.port : 0

  return {
    port,
    originFor(index) {
      return `http://p${index}.localhost:${port}`
    },
    async close() {
      for (const timer of activeTimers) {
        clearInterval(timer)
      }
      activeTimers.clear()
      server.closeAllConnections?.()
      await new Promise((resolve) => server.close(resolve))
    }
  }
}
