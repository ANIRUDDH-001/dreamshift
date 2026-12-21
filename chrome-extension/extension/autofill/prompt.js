// The sign-in prompt at the top centre of the page (docs/passwords.md "AutoFill in Chrome"; design 1 "Like 1Password"):
// icon · title / email · Sign in · ✕, and "Other options ⌄" below it, which opens a searchable list of the logins.
// A closed shadow root in the browser's top layer (Popover API), its own styles from `all: initial`, so the page can
// neither style it nor read it. Only the person's real input (isTrusted) acts. The page never gets a password here: the
// rows hold titles, usernames and sites, and a pick goes to the extension's service worker (content.js).
;(() => {
  if (globalThis.__dsAfPrompt) return

  const CSS = `
:host { all: initial; position: fixed !important; inset: 12px auto auto 50% !important; transform: translateX(-50%) !important; z-index: 2147483647 !important; margin: 0 !important; padding: 0 !important; border: 0 !important; background: transparent !important; overflow: visible !important; width: auto !important; height: auto !important; max-width: none !important; max-height: none !important; color-scheme: light dark; }
* { box-sizing: border-box; }
.w { --fg: #09090b; --mut: #52525b; --ter: #71717a; --line: #e4e4e7; --bg: #fff; --soft: #f4f4f5; --act: #09090b; --actfg: #fff; --sel: #eef2ff;
  font: 13px/1.3 -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, system-ui, sans-serif; color: var(--fg); width: 380px; max-width: calc(100vw - 24px);
  animation: in .16s ease-out; }
@media (prefers-color-scheme: dark) { .w { --fg: #f4f4f5; --mut: #a1a1aa; --ter: #8b8b94; --line: #2e2e33; --bg: #18181b; --soft: #27272a; --act: #fafafa; --actfg: #09090b; --sel: #262a3a; } }
@media (prefers-reduced-motion: reduce) { .w { animation: fade .12s linear; } }
@keyframes in { from { opacity: 0; transform: translateY(-8px); } to { opacity: 1; transform: none; } }
@keyframes fade { from { opacity: 0; } to { opacity: 1; } }
.pill { background: var(--bg); border: 2px solid var(--act); border-radius: 16px; box-shadow: 0 8px 24px rgba(0,0,0,.18); display: flex; gap: 10px; align-items: center; padding: 8px 8px 8px 10px; position: relative; z-index: 2; }
.ico { width: 34px; height: 34px; border-radius: 9px; flex: none; display: grid; place-items: center; font-weight: 700; font-size: 15px; color: #fff; position: relative; }
.ico .star { position: absolute; right: -4px; bottom: -4px; font-size: 11px; color: #eab308; background: var(--bg); border-radius: 50%; width: 15px; height: 15px; display: grid; place-items: center; }
.t { flex: 1; min-width: 0; }
.l1 { font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.l2 { color: var(--fg); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; direction: ltr; }
.l3 { font-size: 11px; color: var(--ter); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; margin-top: 1px; }
.badge { display: inline-block; font-size: 10px; font-weight: 600; color: var(--mut); background: var(--soft); border-radius: 999px; padding: 0 6px; margin-left: 4px; }
button { font: inherit; cursor: pointer; }
.go { background: var(--act); color: var(--actfg); border: 0; border-radius: 9px; padding: 8px 13px; font-weight: 600; font-size: 12.5px; white-space: nowrap; }
.go:focus-visible, .x:focus-visible, .tab:focus-visible, .r:focus-visible { outline: 2px solid #6366f1; outline-offset: 2px; }
.go[disabled] { opacity: .55; cursor: default; }
.x { background: none; border: 0; color: var(--ter); font-size: 15px; padding: 4px 6px; border-radius: 6px; line-height: 1; }
.x:hover { background: var(--soft); }
.tab { display: block; margin: -2px auto 0; background: var(--bg); border: 1px solid var(--line); border-top: 0; border-radius: 0 0 10px 10px; padding: 3px 12px 4px; font-size: 11px; color: var(--mut); position: relative; z-index: 1; }
.dd { margin-top: 6px; background: var(--bg); border: 1px solid var(--line); border-radius: 12px; box-shadow: 0 10px 30px rgba(0,0,0,.18); overflow: hidden; }
.sh { display: flex; gap: 8px; align-items: center; padding: 8px 10px; border-bottom: 1px solid var(--line); }
.sh input { all: unset; flex: 1; font: inherit; color: var(--fg); min-width: 0; }
.sh input::placeholder { color: var(--ter); }
.sh kbd { font: 11px ui-monospace, Menlo, monospace; color: var(--ter); }
.sec { font-size: 10.5px; font-weight: 600; color: var(--ter); text-transform: uppercase; letter-spacing: .04em; padding: 8px 12px 3px; }
.list { max-height: 320px; overflow: auto; padding-bottom: 4px; }
.r { all: unset; display: flex; gap: 10px; align-items: center; padding: 6px 10px; width: 100%; box-sizing: border-box; cursor: pointer; }
.r.on, .r:hover { background: var(--sel); }
.empty { padding: 10px 12px; color: var(--mut); }
.st { display: flex; gap: 10px; align-items: center; }
.dots { display: inline-flex; gap: 3px; }
.dots i { width: 5px; height: 5px; border-radius: 50%; background: var(--mut); animation: b 1s infinite ease-in-out; }
.dots i:nth-child(2) { animation-delay: .15s; } .dots i:nth-child(3) { animation-delay: .3s; }
@keyframes b { 0%, 80%, 100% { opacity: .25; } 40% { opacity: 1; } }
.steps { display: flex; gap: 4px; margin-top: 4px; }
.steps span { font-size: 10.5px; color: var(--ter); }
.steps span.done { color: var(--fg); }
.steps span.now { color: var(--fg); font-weight: 600; }
.note { border-color: #b45309; }
`

  let host = null
  let root = null
  let state = null
  const PALETTE = ['#4f46e5', '#0891b2', '#16a34a', '#ca8a04', '#dc2626', '#9333ea', '#0d9488', '#ea580c', '#475569']
  const colorOf = (s) => { let h = 0; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return PALETTE[h % PALETTE.length] }
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e }

  function mount() {
    if (host?.isConnected) return
    host = document.createElement('dreamshift-autofill')
    root = host.attachShadow({ mode: 'closed' })
    const style = el('style')
    style.textContent = CSS
    root.append(style)
    // The top layer: above the page's own dialogs and anything with a z-index.
    host.setAttribute('popover', 'manual')
    document.documentElement.append(host)
    try { host.showPopover() } catch { /* no Popover API: the fixed position and z-index above */ }
    // A page that removes or hides it gets it back once (not in a loop).
    let back = 0
    new MutationObserver(() => {
      if (!state || host.isConnected || back++ > 3) return
      document.documentElement.append(host)
      try { host.showPopover() } catch {}
    }).observe(document.documentElement, { childList: true })
  }
  const trusted = (e) => e.isTrusted === true

  function icon(row) {
    const box = el('div', 'ico')
    box.style.background = colorOf(row.site || row.title)
    box.textContent = (row.title || row.site || '?').trim().charAt(0).toUpperCase()
    if (row.favorite) box.append(el('span', 'star', '★'))
    return box
  }
  function lines(row, code) {
    const t = el('div', 't')
    t.append(el('div', 'l1', row.title || row.site))
    if (row.user) t.append(el('div', 'l2', row.user)) // a protected vault's account shows only after the unlock
    const l3 = el('div', 'l3', [row.site, row.vaultName].filter(Boolean).join(' · '))
    if (!code && row.otp) l3.append(el('span', 'badge', '2FA'))
    if (!code && row.passkey) l3.append(el('span', 'badge', 'Passkey'))
    t.append(l3)
    return t
  }

  /**
   * Shows the prompt. `rows` ranked (the first is offered), `site` the registrable domain, `mode` 'login' or 'code'.
   * `onPick(row)` runs on Sign in / a pick, `onClose()` on ✕ or Esc, `onSearch(q)` resolves more rows (all logins).
   */
  function show({ rows, site, mode = 'login', onPick, onClose, onSearch, focus = true }) {
    mount()
    state = { rows, site, mode, onPick, onClose, onSearch, open: false, sel: 0, q: '', found: null }
    render()
    if (focus) setTimeout(() => root.querySelector('.go')?.focus({ preventScroll: true }), 30)
  }

  function render() {
    const s = state
    for (const n of [...root.children]) if (n.tagName !== 'STYLE') n.remove()
    const w = el('div', 'w')
    w.setAttribute('role', 'dialog')
    w.setAttribute('aria-label', 'Dreamshift sign-in')
    const first = s.rows[0]
    const pill = el('div', 'pill')
    pill.append(icon(first), lines(first, s.mode === 'code'))
    const go = el('button', 'go', s.mode === 'code' ? 'Fill code' : 'Sign in')
    go.title = `${go.textContent} (Return)`
    go.addEventListener('click', (e) => { if (trusted(e)) s.onPick(first) })
    const x = el('button', 'x', '✕')
    x.title = 'Close (Esc)'
    x.setAttribute('aria-label', 'Close')
    x.addEventListener('click', (e) => { if (trusted(e)) close() })
    pill.append(go, x)
    w.append(pill)
    if (!s.open) {
      const tab = el('button', 'tab', 'Other options ⌄')
      tab.title = 'Other options (↓)'
      tab.addEventListener('click', (e) => { if (trusted(e)) openList() })
      w.append(tab)
    } else w.append(list())
    w.addEventListener('keydown', onKey, true)
    root.append(w)
  }

  function visibleRows() {
    const s = state
    const q = s.q.trim().toLowerCase()
    const base = s.found && q ? s.found : s.rows
    const hit = (r) => !q || [r.title, r.user, r.site, r.vaultName].some((v) => String(v || '').toLowerCase().includes(q))
    return base.filter(hit)
  }

  function list() {
    const s = state
    const dd = el('div', 'dd')
    const sh = el('div', 'sh')
    const inp = el('input')
    inp.placeholder = 'Search'
    inp.setAttribute('aria-label', 'Search logins')
    inp.value = s.q
    inp.addEventListener('input', (e) => {
      if (!trusted(e)) return
      s.q = inp.value
      s.sel = 0
      fill(box)
      if (s.onSearch && s.q.trim().length >= 2) {
        const q = s.q
        void s.onSearch(q).then((more) => { if (state === s && s.q === q) { s.found = more; fill(box) } }).catch(() => {})
      }
    })
    sh.append(el('span', '', '⌕'), inp, el('kbd', '', '↑↓ ↵'))
    const box = el('div', 'list')
    box.setAttribute('role', 'listbox')
    dd.append(sh, box)
    fill(box)
    setTimeout(() => inp.focus({ preventScroll: true }), 0)
    return dd
  }

  function fill(box) {
    const s = state
    box.textContent = ''
    const rows = visibleRows()
    if (!rows.length) { box.append(el('div', 'empty', 'No logins found')); return }
    const q = s.q.trim()
    let section = ''
    rows.forEach((r, i) => {
      const sec = q ? 'Found' : r.suggested ? (s.mode === 'code' ? `One-time codes for ${s.site}` : `Suggestions for ${s.site}`) : 'All logins'
      if (sec !== section) { box.append(el('div', 'sec', sec)); section = sec }
      const b = el('button', `r${i === s.sel ? ' on' : ''}`)
      b.setAttribute('role', 'option')
      b.setAttribute('aria-selected', String(i === s.sel))
      b.append(icon(r), lines(r, s.mode === 'code'))
      b.addEventListener('click', (e) => { if (trusted(e)) s.onPick(r) })
      box.append(b)
    })
  }

  function openList() {
    state.open = true
    render()
  }
  function close() {
    const s = state
    hide()
    s?.onClose?.()
  }

  function onKey(e) {
    if (!trusted(e) || !state) return
    const s = state
    e.stopPropagation()
    if (e.key === 'Escape') {
      e.preventDefault()
      if (s.open) { s.open = false; s.q = ''; render(); root.querySelector('.go')?.focus() } else close()
      return
    }
    if (!s.open) {
      if (e.key === 'ArrowDown') { e.preventDefault(); openList() }
      return
    }
    const rows = visibleRows()
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      s.sel = Math.max(0, Math.min(rows.length - 1, s.sel + (e.key === 'ArrowDown' ? 1 : -1)))
      fill(root.querySelector('.list'))
      root.querySelector('.r.on')?.scrollIntoView({ block: 'nearest' })
    } else if (e.key === 'Enter') {
      e.preventDefault()
      if (rows[s.sel]) s.onPick(rows[s.sel])
    }
  }

  /** While a sign-in runs: the login, what happens now, and the steps (Email, Password, Code). ✕ stops it. */
  function busy({ row, text, steps = [], now = '', onStop }) {
    mount()
    state = { rows: [row], busy: true, onClose: onStop, args: { row, text, steps, now, onStop } }
    for (const n of [...root.children]) if (n.tagName !== 'STYLE') n.remove()
    const w = el('div', 'w')
    w.setAttribute('role', 'status')
    const pill = el('div', 'pill')
    const t = el('div', 't')
    t.append(el('div', 'l1', row.title || row.site))
    if (row.user) t.append(el('div', 'l2', row.user))
    const st = el('div', 'l3 st')
    const dots = el('span', 'dots')
    dots.append(el('i'), el('i'), el('i'))
    st.append(dots, el('span', '', text))
    t.append(st)
    if (steps.length) {
      const sw = el('div', 'steps')
      const at = steps.indexOf(now)
      steps.forEach((x, i) => { sw.append(el('span', i < at ? 'done' : i === at ? 'now' : '', `${i < at ? '✓ ' : ''}${x}`)); if (i < steps.length - 1) sw.append(el('span', '', '›')) })
      t.append(sw)
    }
    const x = el('button', 'x', '✕')
    x.title = 'Stop (Esc)'
    x.setAttribute('aria-label', 'Stop')
    x.addEventListener('click', (e) => { if (trusted(e)) close() })
    pill.append(icon(row), t, x)
    w.append(pill)
    w.addEventListener('keydown', (e) => { if (trusted(e) && e.key === 'Escape') close() }, true)
    root.append(w)
  }

  /** The page moved on to the next step while the sign-in runs (the value is still on its way): that step shows now
   *  (the names of steps.js `stepName`). */
  const STEP = { username: 'Email', password: 'Password', otp: 'Code', login: 'Sign in' }
  function advance(kind) {
    const a = state?.busy && state.args
    const now = STEP[kind]
    if (!a || !now || !a.steps.includes(now) || a.now === now) return
    busy({ ...a, now, text: kind === 'otp' ? 'Entering your verification code…' : 'Signing in…' })
  }

  /** A short message ("Go to the sign-in page to continue"), with ✕; goes by itself after `ms`. */
  function notice({ title, detail = '', ms = 12_000 }) {
    mount()
    state = { rows: [], notice: true }
    for (const n of [...root.children]) if (n.tagName !== 'STYLE') n.remove()
    const w = el('div', 'w')
    w.setAttribute('role', 'alert')
    const pill = el('div', 'pill note')
    const t = el('div', 't')
    t.append(el('div', 'l1', title))
    if (detail) t.append(el('div', 'l3', detail))
    const x = el('button', 'x', '✕')
    x.setAttribute('aria-label', 'Close')
    x.addEventListener('click', (e) => { if (trusted(e)) hide() })
    pill.append(t, x)
    w.append(pill)
    root.append(w)
    const mine = state
    setTimeout(() => { if (state === mine) hide() }, ms)
  }

  function hide() {
    state = null
    if (host) { try { host.hidePopover() } catch {} host.remove() }
    host = null
    root = null
  }

  const shown = () => (state ? (state.busy ? 'busy' : state.notice ? 'notice' : 'prompt') : '')
  /** Whether an event came from inside the prompt (the page's own keys and clicks stop a running sign-in, ours not). */
  const isOurs = (e) => !!host && e.composedPath?.().includes(host)

  globalThis.__dsAfPrompt = { show, busy, advance, notice, hide, shown, isOurs }
})()
