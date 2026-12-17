export const page = `<!doctype html><html lang="en"><head><meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<style>
:root{font:13px -apple-system,BlinkMacSystemFont,system-ui,sans-serif;color:#161e21;--glass:rgba(246,250,251,.73);--edge:#ffffffbe;--line:#12313721;--soft:#2b3c4010;--accent:#096d60;--secondary:#3e4e51;--solid:#1c2526;--reverse:white}
.dark{color:#fbfcfc;--glass:rgba(21,27,34,.73);--edge:#ffffff40;--line:#fff2;--soft:#ffffff14;--accent:#67e4cc;--secondary:#d0dadd;--solid:#f1f7f6;--reverse:#182121;color-scheme:dark}
html{background:transparent}
body{margin:0}
main{box-sizing:border-box;height:100vh;overflow:hidden;border:1px solid var(--edge);border-radius:19px;background:linear-gradient(125deg,#ffffff12,transparent 68%),var(--glass);backdrop-filter:blur(24px) saturate(1.45)}
[hidden]{display:none!important}
header,footer,nav,button,.label{display:flex;align-items:center}
header{height:62px;padding:0 13px 0 18px;gap:12px;-webkit-app-region:drag;user-select:none}
section{min-width:0;flex:1}
strong,small{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
main>strong{display:grid;place-items:center;height:100%}
strong{font-weight:600;font-size:14px}
small{color:var(--secondary);font-size:12px;margin-top:2px}
svg{width:15px;height:15px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;flex:none}
#wave{display:flex;align-items:center;gap:2px;height:20px;color:var(--accent)}
#wave i{width:2.5px;background:currentColor;border-radius:2px}
#activity:not(:empty)::after{content:" · "}
#status{font-variant-numeric:tabular-nums}
progress{appearance:none;display:block;width:100%;height:4px;border-radius:4px;overflow:hidden;margin-top:4px}
progress::-webkit-progress-bar{background:var(--line)}
progress::-webkit-progress-value{background:var(--accent);border-radius:4px}
@media(prefers-reduced-motion:no-preference){
#wave{transform:scaleY(var(--amplitude,.4));transition:transform 85ms ease-out}
#wave i{animation:voice .72s ease-in-out infinite}}
@keyframes voice{0%,100%{transform:scaleY(.32)}40%{transform:scaleY(1)}72%{transform:scaleY(.51)}}
#count{font-size:12px;color:var(--accent);font-weight:550;white-space:nowrap}
button{font:inherit;padding:6px 9px;border:0;border-radius:8px;color:inherit;background:transparent;cursor:pointer;gap:6px;-webkit-app-region:no-drag}
button:hover{background:var(--line)}
button:disabled{cursor:default}
#evaluation{color:var(--accent);background:var(--soft);max-width:90px;overflow:hidden}
#toggle{padding:6px;background:var(--soft)}
#toggle[aria-expanded=true] svg{transform:rotate(180deg)}
footer{height:46px;margin:0 12px;gap:3px;border-top:1px solid var(--line);box-sizing:border-box}
#return{margin-left:auto}
#body{height:154px;box-sizing:border-box;margin:0 17px;border-top:1px solid var(--line);display:flex;flex-direction:column}
.label{font-size:12px;color:var(--secondary);gap:5px;margin:12px 0 6px}
.label svg{width:13px;height:13px}
p{font-size:14px;line-height:20px;white-space:pre-line;margin:0;overflow-wrap:anywhere;overflow:auto}
nav{margin:auto 0 12px;gap:5px}
#draft{background:var(--solid);color:var(--reverse);padding-inline:12px}
#dismiss{margin-left:auto;color:var(--secondary)}
</style></head>
<body><main>
<header>
<div id="wave" aria-hidden="true">${[9, 14, 18, 13, 20, 17, 12, 19, 15, 10].map((h, i) => `<i style="height:${h}px;animation-delay:-${i * 290}ms"></i>`).join('')}</div>
<svg hidden id="paused" viewBox="0 0 24 24" aria-hidden="true"><path stroke-width="4" d="M8 5v14M16 5v14"/></svg>
<section><strong id="status"></strong><small><span id="activity"></span><span id="source"></span></small><progress hidden id="progress" max="100"></progress></section>
<button hidden id="evaluation"></button><span id="count"></span><button id="toggle"><svg viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></svg></button>
</header>
<div hidden id="body">
<div class="label"><svg viewBox="0 0 24 24"><rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/></svg>Private suggestion</div>
<p id="tip"></p>
<nav id="actions">
<button id="draft"><svg viewBox="0 0 24 24"><path d="m15 5 4 4M5 15 17 3q1-1 3 1t1 3L9 19l-5 1z"/></svg>Draft</button>
<button id="save" title="Keep in this listening session"><svg viewBox="0 0 24 24"><path d="M5 5q0-2 2-2h10q2 0 2 2v16l-7-5-7 5z"/></svg><span id="save-label">Save</span></button>
<button id="dismiss">Dismiss</button>
</nav></div>
<footer>
<button id="pause"><svg viewBox="0 0 24 24"><path id="pause-icon" stroke-width="3" d="M8 5v14M16 5v14"/></svg><span id="pause-label"></span></button>
<button id="stop"><svg viewBox="0 0 24 24"><rect x="5" y="5" width="14" height="14" rx="2"/></svg>Stop</button>
<button id="return"><svg viewBox="0 0 24 24"><path d="M20 5v7a3 3 0 0 1-3 3H4m5-5-5 5 5 5"/></svg>Return to chat</button>
</footer>
</main></body></html>`
