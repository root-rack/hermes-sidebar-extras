// Loads the plugin in jsdom on a virtual clock, with a stand-in for the app and its SDK.
// Usage: npm install --prefix DIR jsdom@26.1.0 && JSDOM_DIR=DIR node --test tests/plugin.test.mjs
// (jsdom 31 needs Node 22; this was run on Node 20.)
// jsdom has no layout engine: CSS is checked as resolved declarations, not as pixels.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { performance } from 'node:perf_hooks'
import test from 'node:test'

const { JSDOM } = createRequire((process.env.JSDOM_DIR ?? '.') + '/x.js')('jsdom')
const SOURCE = readFileSync(new URL('../desktop/plugin.js', import.meta.url), 'utf8').replace(/^import .*$/gm, '').replace('export default', 'return')
const [TIMER, HIT, COUNT] = ['\uf520\u2009', '\u{f00e8}\u2009', '\u{f036a}\u2009']
const SEP = ' \u2022 '
const OFF = { cacheIcons: false, cacheTimer: false, cacheHit: false, contextSize: false, cost: false }
// The plugin's line as [cache state, the rest], with the separators its CSS draws.
const readLine = item => {
  const texts = [...(item.querySelector(':scope > [data-extras-line]')?.children ?? [])].map(e => e.textContent)
  const cache = /(live|cold)$/.exec(texts[0])?.[0] ?? null
  const rest = texts.slice(cache ? 1 : 0)
  return [cache, rest.length ? (cache ? SEP : '') + rest.join(SEP) : null]
}
// Every settings element, including those nested under the health bar.
const fields = w => w.page.render().props.children.flatMap(c => c?.key === 'alerts' ? c.props.children : c).filter(Boolean)
const settle = async () => { for (let i = 0; i < 60; i++) await new Promise(r => setImmediate(r)) }

const T0 = 1_800_000_000_000
const key = (id, profile = 'default') => JSON.stringify(['', profile, id])
const rowHtml = (id, profile) => `<div class="portal-session-item" data-actions="" data-session-key='${key(id, profile)}'><div class="portal-session-row"><span class="portal-row-mark" data-state="working"><svg class="portal-indicator-glyph"></svg></span><button class="portal-session-open"><span class="portal-session-title">${id}</span></button><span class="portal-session-meta"><time>2m</time></span></div><button class="portal-row-action"></button></div>`
const group = (name, count, inner) => `<div class="portal-project-group" id="${name}"><div class="portal-project-item"><button class="portal-project-row"><span class="portal-project-count">${count}</span><svg class="portal-project-chevron"></svg></button></div>${inner}</div>`
const chats = inner => `<div class="portal-project-chats">${inner}</div>`
const EMPTY_NEW = '<button class="portal-project-empty-new">New chat</button>'

// Tests start with quieting on and the health bar and archive button off; `defaults` starts from
// what the plugin itself defaults to.
function boot({ rows = ['live', 'cold', 'none'], prefs = {}, stats, fail, home = 'default', html, store, defaults, legacy } = {}) {
  const dom = new JSDOM(`<!doctype html><body><main id="transcript"><p>x</p></main><div id="host"><div class="portal-sidebar">
    <div class="portal-project-import-banner"></div>
    ${group('empty', 0, chats(EMPTY_NEW))}${group('closed', 0, '')}${group('draft', 0, chats('<div class="portal-session-item"><div class="portal-session-row"></div></div>'))}
    ${group('older', 0, chats('<button class="portal-session-more"></button>'))}${group('full', rows.length, chats(html ?? rows.map(r => rowHtml(r)).join('')))}
    </div></div></body>`, { url: 'http://localhost/' })
  const { document, MutationObserver, MouseEvent, Event } = dom.window
  const w = { dom, document, Event, MouseEvent, now: T0, calls: [], profiles: [], framesRun: 0, warns: 0, writes: 0, timers: new Map(), frames: new Map(), hidden: false, disposers: [], store: { ...structuredClone(store), prefs: { hideEmpty: true, health: false, archiveButton: false, ...prefs } }, paints: 0 }
  let seq = 0
  Object.defineProperty(document, 'hidden', { get: () => w.hidden })
  // Every write inside the sidebar, however it is made.
  new MutationObserver(records => { w.writes += records.length }).observe(document.querySelector('.portal-sidebar'), { attributes: true, characterData: true, childList: true, subtree: true })
  w.stats = stats ?? {
    live: { prompt_cache_warm_until: T0 / 1000 + 3725.5, prompt_tokens: 200, cache_read_tokens: 150 },
    cold: { prompt_cache_warm_until: 0, prompt_tokens: 100, cache_read_tokens: 33 },
    none: { prompt_tokens: 0, cache_read_tokens: 0 }
  }
  w.sessions = rows.map((id, i) => ({ id, message_count: i + 5, last_active: 1, model: 'm', prompt_cache_clock: null }))
  const host = {
    state: { gatewayProfile: { get: () => w.home ?? home } },
    listPersistedSessions: async (_r, o) => { w.calls.push('list:' + o.profile); await w.hold; if (w.listFails === true || w.listFails === o.profile) throw new Error('down'); if (w.listErrors) return { sessions: [], errors: [{ profile: o.profile, error: 'Could not read' }] }; return { sessions: structuredClone(w.sessions) } },
    request: async (m, { session_id: id, profile }) => { w.calls.push('stats:' + id); w.profiles.push(profile); await w.hold; await w.holdStats; if (fail?.[id]) throw new Error(fail[id]); return structuredClone(w.stats[id]) }
  }
  w.events = new Set()
  w.ready_ = new Set()
  w.emit = () => w.events.forEach(f => f({ type: 'sessions.changed', payload: {} }))
  const atom = v => ({ get: () => v, set: n => { v = n } })
  const D = class extends Date { static now() { return w.now } }
  const plugin = new Function('atom', 'host', 'Input', 'ToggleRow', 'useValue', 'jsx', 'document', 'window', 'MutationObserver', 'requestAnimationFrame', 'cancelAnimationFrame', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'console', SOURCE)(
    atom, host, 'Input', 'ToggleRow', a => a.get(), (type, props, k) => ({ type, props, key: k }), document, dom.window, MutationObserver,
    f => (w.frames.set(++seq, f), seq), id => w.frames.delete(id),
    (f, ms) => (w.timers.set(++seq, { f, at: w.now + ms }), seq), id => w.timers.delete(id),
    (f, ms) => (w.timers.set(++seq, { f, at: w.now + ms, every: ms }), seq), id => w.timers.delete(id), D, { warn: () => w.warns++ })
  // Full scans of the sidebar.
  const qsa = document.querySelectorAll.bind(document)
  for (const proto of [dom.window.Document.prototype, dom.window.Element.prototype]) {
    const real = proto.querySelectorAll
    proto.querySelectorAll = function (q) { if (q === '.portal-project-group') w.paints++; return real.call(this, q) }
  }
  if (defaults) delete w.store.prefs
  if (legacy) dom.window.localStorage.setItem('hermes.plugin.sidebar-extras.prefs', legacy)
  plugin.register({ storage: { get: (k, d) => w.store[k] === undefined ? d : JSON.parse(JSON.stringify(w.store[k])), set: (k, v) => { w.store[k] = JSON.parse(JSON.stringify(v)) } }, registerSettingsPage: p => { w.page = p }, onDispose: f => w.disposers.push(f), onEvent: (type, f) => { const set = type === 'sessions.changed' ? w.events : w.ready_; assert.ok(type === 'sessions.changed' || type === 'gateway.ready'); set.add(f); w.disposers.push(() => set.delete(f)) } })
  w.frame = async () => { await settle(); if (!w.hidden) { const fs = [...w.frames.values()]; w.frames.clear(); w.framesRun += fs.length; fs.forEach(f => f()) } await settle() }
  // By default a change is reported every 30 s, as while agents write; `w.quiet` reports none.
  let report = T0 + 30_000
  w.advance = async ms => {
    const end = w.now + ms
    for (;;) {
      const next = [...w.timers].sort((a, b) => a[1].at - b[1].at)[0]
      if (report <= end && (!next || report <= next[1].at)) {
        w.now = Math.max(w.now, report); report += 30_000
        if (!w.quiet) { w.emit(); await w.frame() }
        continue
      }
      if (!next || next[1].at > end) break
      const [id, t] = next
      w.now = t.at
      t.every ? (t.at += t.every) : w.timers.delete(id)
      t.f(); await w.frame()
    }
    w.now = end; await w.frame()
  }
  w.toggle = async patch => { for (const [k, v] of Object.entries(patch)) fields(w).find(c => c.key === k).props.onChange(v); await w.frame(); await w.frame() }
  w.ready = async () => { for (let i = 0; i < 5; i++) await w.frame() }
  w.state = () => [...qsa('.portal-project-group, .portal-session-item')].map(e => [e.id || e.dataset.sessionKey, e.getAttribute('data-empty-project'), e.getAttribute('data-has-chats'), ...readLine(e)])
  w.css = () => document.head.querySelector('style').textContent
  w.take = () => w.calls.splice(0)
  return w
}
const ready = async o => { const w = boot(o); await w.ready(); return w }

// Every declaration the plugin's CSS gives each of the app's elements, after the cascade, keyed by
// "project class". Pseudo-elements and row buttons are left out: they are tested on their own.
function resolved(w) {
  const out = {}
  const text = w.css().replace(/\/\*[\s\S]*?\*\//g, '')
  const spec = s => { const c = s.replace(/:is\(([^)]*)\)/g, (_, i) => i.split(',')[0]).replace(/:not\(([^)]*)\)/g, '$1'); return (c.match(/\.[\w-]+|\[[^\]]+\]/g) ?? []).length }
  let order = 0
  for (const [, sels, body] of text.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
    order++
    for (const sel of sels.trim().split(/,(?![^(]*\))/).map(s => s.trim())) {
      if (sel.includes('::')) continue
      if (sel.endsWith('> .portal-row-action')) continue
      ;[...w.document.querySelectorAll('.portal-sidebar *:not([data-extras-line], [data-extras-line] *)')].forEach((el, i) => {
        if (!el.matches(sel)) return
        for (const d of body.split(';').map(x => x.trim()).filter(Boolean)) {
          const at = d.indexOf(':'); const p = d.slice(0, at).trim(); const v = d.slice(at + 1).trim()
          const slot = i; const rank = spec(sel) * 1000 + order
          out[slot] ??= {}
          if (!out[slot][p] || out[slot][p][0] <= rank) out[slot][p] = [rank, v]
        }
      })
    }
  }
  const named = {}
  ;[...w.document.querySelectorAll('.portal-sidebar *:not([data-extras-line], [data-extras-line] *)')].forEach((el, i) => {
    if (!out[i]) return
    const name = `${el.closest('.portal-project-group')?.id ?? ''} ${el.classList[0]}`.trim()
    const decls = Object.entries(out[i]).map(([p, [, x]]) => `${p}: ${x}`).sort().join('; ')
    assert.equal(named[name] ?? decls, decls, `${name} styled alike`)
    named[name] = decls
  })
  return named
}

const HIDDEN = 'visibility: hidden'
const QUIET = {
  'empty portal-project-count': HIDDEN, 'empty portal-project-chevron': HIDDEN, 'empty portal-project-chats': 'display: none', 'empty portal-project-row': 'cursor: default',
  'closed portal-project-count': HIDDEN, 'closed portal-project-chevron': HIDDEN, 'closed portal-project-row': 'cursor: default',
  'draft portal-project-count': HIDDEN, 'older portal-project-count': HIDDEN
}
const SORTED = { 'portal-project-import-banner': 'order: -2', 'full portal-project-group': 'order: -1' }
const BLUE = { 'full portal-project-count': 'color: var(--portal-text-brand)' }
const LINES = {
  'full portal-session-item': 'align-items: baseline; flex-wrap: wrap; isolation: isolate; padding-block: 0.5rem',
  'full portal-session-row': 'flex: 1 0 100%; isolation: auto; min-height: 0; order: 2; position: static'
}
const STYLED = { ...QUIET, ...SORTED, ...BLUE, ...LINES }
const without = part => Object.fromEntries(Object.entries(STYLED).filter(([name]) => !(name in part)))
const LABELS = [`${SEP}${TIMER}1h02m${SEP}${HIT}75%`, `${SEP}${HIT}33%`, null]
const shown = w => w.state().slice(-3).map(s => s[4])

test('attributes, lines and resolved CSS with these toggles on', async () => {
  const w = await ready()
  const by = Object.fromEntries(w.state().map(([k, ...v]) => [k, v]))
  assert.deepEqual(by[key('live')], [null, null, 'live', LABELS[0]])
  assert.deepEqual(by[key('cold')], [null, null, 'cold', LABELS[1]])
  assert.deepEqual(by[key('none')], [null, null, null, null])
  assert.deepEqual(['empty', 'closed', 'draft', 'older', 'full'].map(k => by[k].slice(0, 2)), [['', null], ['', null], [null, null], [null, null], [null, '']])
  assert.deepEqual(resolved(w), STYLED)
})

test('countdown to the minute, through hours, minutes, <1m and live to cold', async () => {
  const stats = { a: { prompt_cache_warm_until: T0 / 1000 + 3605.5 }, b: { prompt_cache_warm_until: T0 / 1000 + 8.5 } }
  const w = await ready({ rows: ['a', 'b'], stats })
  const seen = []
  for (let i = 0; i < 20; i++) { await w.advance(1000); seen.push(w.state().slice(-2).map(s => s.slice(3))) }
  const a = i => ['live', `${SEP}${TIMER}${i < 5 ? '1h00m' : '59m'}`]
  const b = i => (i < 8 ? ['live', `${SEP}${TIMER}<1m`] : ['cold', null])
  assert.deepEqual(seen, Array.from({ length: 20 }, (_, i) => [a(i), b(i)]))
})

test('each toggle alone off drops only its own styles or reading', async () => {
  for (const [toggle, css, text] of [
    ['hideEmpty', without(QUIET), LABELS],
    ['sortChats', without(SORTED), LABELS],
    ['blueCount', without(BLUE), LABELS],
    ['cacheTimer', STYLED, [`${SEP}${HIT}75%`, LABELS[1], null]],
    ['cacheHit', STYLED, [`${SEP}${TIMER}1h02m`, null, null]]
  ]) {
    const w = await ready({ prefs: { [toggle]: false } })
    assert.deepEqual([resolved(w), shown(w)], [css, text], toggle)
  }
})

test('icons off: same text; rows without a reading are not padded', async () => {
  const w = await ready({ prefs: { cacheIcons: false } })
  assert.deepEqual(shown(w), [`${TIMER}1h02m${SEP}${HIT}75%`, `${HIT}33%`, null])
  assert.doesNotMatch(JSON.stringify(resolved(await ready({ prefs: OFF }))), /padding-block/)
})

test('toggles off fetch nothing and run no countdown; switching on fetches at once', async () => {
  const w = await ready({ prefs: OFF })
  await w.advance(60_000)
  assert.deepEqual([w.take(), w.timers.size], [[], 0])
  await w.toggle({ cacheTimer: true })
  assert.ok(w.state().some(s => s[4] === `${TIMER}1h01m`))
  await w.toggle({ cacheTimer: false })
  assert.ok(w.state().every(s => s[4] === null))
})

const clicks = (w, id) => { let n = 0; const b = w.document.querySelector(`#${id} .portal-project-row`); b.addEventListener('click', () => n++, { once: true }); b.querySelector('svg').dispatchEvent(new w.MouseEvent('click', { bubbles: true, cancelable: true })); return n }

test('empty project click is blocked, others are not, and the toggle releases it', async () => {
  const w = await ready()
  assert.deepEqual(['empty', 'full', 'draft'].map(id => clicks(w, id)), [0, 1, 1])
  await w.toggle({ hideEmpty: false })
  assert.equal(clicks(w, 'empty'), 1)
})

test('defaults: empty projects are left alone until quieting is switched on', async () => {
  const w = await ready({ defaults: true })
  const off = fields(w).filter(c => c.props?.checked === false).map(c => c.key)
  assert.deepEqual(off, ['hideEmpty', 'alertHit', 'alertCost'])
  assert.equal(clicks(w, 'empty'), 1)
  assert.doesNotMatch(w.css(), /data-empty-project/)
  assert.equal(w.document.querySelector('[data-empty-project]'), null)
  await w.toggle({ hideEmpty: true })
  assert.equal(clicks(w, 'empty'), 0)
  assert.match(w.css(), /data-empty-project/)
  assert.ok(w.document.querySelector('#empty').hasAttribute('data-empty-project'))
  await w.toggle({ hideEmpty: false })
  assert.equal(w.document.querySelector('[data-empty-project]'), null)
})

test('settings stored under the old plugin name are not read', async () => {
  const w = await ready({ defaults: true, legacy: '{"cost":false}' })
  assert.equal(w.store.prefs, undefined)
  assert.equal(fields(w).find(c => c.key === 'cost').props.checked, true)
})

test('sidebar changes repaint: count text, added row, changed session key, remount', async () => {
  const w = boot(); await w.ready()
  const $ = s => w.document.querySelector(s)
  $('#empty .portal-project-count').firstChild.data = '3'; await w.frame()
  assert.ok($('#empty').hasAttribute('data-has-chats') && !$('#empty').hasAttribute('data-empty-project'))
  w.stats.fresh = w.stats.live; w.sessions.push({ id: 'fresh', message_count: 1 })
  $('#full .portal-project-chats').insertAdjacentHTML('beforeend', rowHtml('fresh')); await w.ready()
  assert.equal(w.state().at(-1)[4], `${SEP}${TIMER}1h02m${SEP}${HIT}75%`)
  $('#full .portal-session-item').setAttribute('data-session-key', key('cold')); await w.frame()
  assert.equal(readLine($('#full .portal-session-item'))[0], 'cold')
  const copy = $('#host').cloneNode(true)
  copy.querySelectorAll('[data-extras-line]').forEach(e => e.remove())
  const html = copy.innerHTML.replace(/ data-(empty-project|has-chats|has-extras)="[^"]*"/g, '')
  $('#host').innerHTML = ''; await w.frame()
  assert.equal(w.timers.size, 0, 'no countdown for a removed sidebar')
  $('#host').innerHTML = html; await w.frame()
  assert.ok(w.state().filter(s => s[3]).length >= 3, 'painted in the first frame after remount')
  $('#empty .portal-project-count').firstChild.data = '0'; await w.frame()
  assert.ok($('#empty').hasAttribute('data-empty-project'), 'new sidebar is observed')
})

test('own writes do not retrigger either observer', async () => {
  const w = await ready({ rows: ['cold'] })
  await w.frame(); await w.frame()
  assert.equal(w.frames.size, 0)
})

test('polling asks only live and changed chats, and catches an extension that lands after the last live poll', async () => {
  const w = boot(); await w.ready()
  assert.deepEqual(w.take(), ['list:default', 'stats:live', 'stats:cold', 'stats:none'])
  await w.advance(30_000)
  assert.deepEqual(w.take(), ['list:default', 'stats:live'])
  w.sessions[1].message_count++; w.stats.cold = { prompt_cache_warm_until: w.now / 1000 + 40, prompt_tokens: 10, cache_read_tokens: 9 }
  await w.advance(30_000)
  assert.deepEqual(w.take(), ['list:default', 'stats:live', 'stats:cold'])
  w.stats.cold.prompt_cache_warm_until += 300 // between polls
  await w.advance(30_000)
  assert.ok(w.take().includes('stats:cold'))
  assert.equal(w.state().find(s => s[0] === key('cold'))[3], 'live')
  w.stats.cold.prompt_cache_warm_until = w.now / 1000 + 40
  await w.advance(30_000); w.take() // this poll sees 10 s left
  w.stats.cold.prompt_cache_warm_until = w.now / 1000 + 300 // extended after the last answer, before expiry
  await w.advance(29_000)
  assert.equal(w.state().find(s => s[0] === key('cold'))[3], 'cold')
  await w.advance(1000)
  assert.equal(w.state().find(s => s[0] === key('cold'))[3], 'live')
  w.stats.cold.prompt_cache_warm_until = 0
  await w.advance(30_000); w.take()
  await w.advance(30_000)
  assert.deepEqual(w.take(), ['list:default', 'stats:live'], 'cold and unchanged: no longer asked')
})

test('failures: transient ones are asked again at the next report, not_found waits for a change, a failed list falls back to asking all', async () => {
  const fail = { cold: 'Hermes gateway unavailable', none: 'not_found' }
  const w = boot({ fail }); await w.ready(); w.take()
  await w.advance(30_000)
  assert.deepEqual(w.take(), ['list:default', 'stats:live', 'stats:cold'])
  delete fail.cold; await w.advance(30_000); w.take()
  assert.equal(w.state().find(s => s[0] === key('cold'))[3], 'cold')
  w.listFails = true; await w.advance(30_000)
  assert.deepEqual(w.take(), ['list:default', 'stats:live', 'stats:cold', 'stats:none'])
})

test('hidden window: no requests, no paints; showing it catches up', async () => {
  const w = boot(); await w.ready(); w.take()
  w.hidden = true; w.writes = 0
  await w.advance(120_000)
  assert.deepEqual([w.take().length, w.writes], [0, 0])
  w.hidden = false; w.document.dispatchEvent(new w.Event('visibilitychange')); await w.ready()
  assert.ok(w.take().includes('list:default'))
  assert.match(w.state().find(s => s[0] === key('live'))[4], new RegExp(`^${SEP}${TIMER}1h00m`))
})

test('dispose leaves nothing behind, even with requests in flight', async () => {
  for (const wait of [true, false]) {
    const w = boot(); if (wait) await w.ready(); else { const f = [...w.frames.values()]; w.frames.clear(); f.forEach(x => x()) }
    w.disposers.forEach(f => f()); await settle()
    assert.deepEqual([w.timers.size, w.frames.size, w.document.head.querySelectorAll('style').length], [0, 0, 0])
    assert.doesNotMatch(w.document.body.innerHTML, /data-(empty-project|has-chats|has-extras|extras-line|session-health)/)
  }
})

const item = (w, id) => w.document.querySelector(`[data-session-key='${key(id)}']`)
const bar = (w, id) => item(w, id).getAttribute('data-session-health')
const texts = (w, id) => [...(item(w, id).querySelector('[data-extras-line]')?.children ?? [])].map(e => e.textContent)
const coloured = (w, id) => [...item(w, id).querySelectorAll('[data-extras-line] > [data-session-health]')].map(e => [e.dataset.sessionHealth, e.textContent])
const type = async (w, name, value) => {
  const inputs = fields(w).flatMap(c => c.props.children ?? [])
  inputs.find(c => c.key === name).props.children[1].props.onChange({ target: { value } })
  await w.ready()
}
const warm = (left, extra) => ({ prompt_cache_warm_until: left ? T0 / 1000 + left : 0, prompt_tokens: 100, cache_read_tokens: 90, ...extra })

test('health bar: time left and cold alert; cleared by the toggle and on dispose', async () => {
  const stats = { ok: warm(3000), soon: warm(500), due: warm(200), miss: warm(3000, { cache_read_tokens: 40 }), cold: warm(0) }
  const w = boot({ rows: Object.keys(stats), stats, prefs: { health: true } }); await w.ready()
  const read = () => Object.keys(stats).map(id => bar(w, id))
  assert.deepEqual(read(), [null, 'warn', 'crit', null, 'crit'])
  await w.toggle({ alertCold: false }); assert.equal(read()[4], null)
  await w.toggle({ health: false }); assert.ok(read().every(v => v === null))
  await w.toggle({ health: true }); w.disposers.forEach(f => f()); assert.ok(read().every(v => v === null))
})

test('cost: actual before estimated, nothing when absent or zero, from the list alone', async () => {
  const w = boot({ rows: ['est', 'act', 'free', 'zero', 'tiny', 'none'], prefs: { ...OFF, cost: true } })
  const cost = [{ estimated_cost_usd: 1.234 }, { estimated_cost_usd: 1, actual_cost_usd: 2.5 }, { estimated_cost_usd: 1, actual_cost_usd: 0 }, { estimated_cost_usd: 0, actual_cost_usd: null }, { estimated_cost_usd: 0.001 }, {}]
  w.sessions.forEach((s, i) => Object.assign(s, cost[i]))
  await w.ready()
  const read = () => ['est', 'act', 'free', 'zero', 'tiny', 'none'].map(id => texts(w, id).join())
  assert.deepEqual(read(), ['$1.23', '$2.50', '', '', '', ''])
  assert.deepEqual(w.take(), ['list:default'])
  w.sessions[0].estimated_cost_usd = 7; await w.advance(30_000)
  assert.deepEqual([read()[0], w.take(), w.timers.size], ['$7.00', ['list:default'], 0])
  await w.toggle({ cost: false }); await w.advance(30_000)
  assert.deepEqual([read()[0], w.take()], ['', []])
})

test('context: from session.stats, kept when the gateway answers 0 and between starts', async () => {
  const stats = { a: warm(3000, { context_length: 1_000_000, context_tokens: 119_600 }), b: warm(0, { context_length: 1_000_000, context_tokens: 0 }), c: warm(0) }
  const only = { ...OFF, contextSize: true }
  const w = boot({ rows: ['a', 'b', 'c'], stats, prefs: only }); await w.ready()
  const read = x => ['a', 'b', 'c'].map(id => texts(x, id).join())
  assert.deepEqual(read(w), [`${COUNT}120k`, '', ''])
  w.stats.a.context_tokens = 0; w.take(); await w.advance(30_000)
  assert.deepEqual([read(w)[0], w.take()], [`${COUNT}120k`, ['list:default', 'stats:a']])
  const again = boot({ rows: ['a', 'b', 'c'], stats, prefs: only, store: w.store }); await again.frame()
  assert.deepEqual(read(again), [`${COUNT}120k`, '', ''])
  await again.ready(); assert.deepEqual(again.take(), ['list:default', 'stats:a'], 'unknown is not asked again')
  await again.toggle({ contextSize: false }); assert.deepEqual(read(again), ['', '', ''])
})

test('context and cost alerts: cold chats too, limits editable, cost off by default', async () => {
  const size = n => ({ context_length: 1_000_000, context_tokens: n })
  const stats = { low: warm(0, size(149_999)), mid: warm(0, size(150_000)), big: warm(0, size(300_000)), hot: warm(3000, size(200_000)) }
  const w = boot({ rows: Object.keys(stats), stats, prefs: { health: true, alertCold: false } })
  w.sessions.forEach((s, i) => { s.estimated_cost_usd = [4.99, 5, 10, 0][i] })
  await w.ready()
  const read = () => Object.keys(stats).map(id => bar(w, id))
  assert.deepEqual(read(), [null, 'warn', 'crit', 'warn'])
  assert.deepEqual(coloured(w, 'big'), [['crit', `${COUNT}300k`]])
  await w.toggle({ alertContext: false }); assert.deepEqual(read(), [null, null, null, null])
  await w.toggle({ alertCost: true }); assert.deepEqual(read(), [null, 'warn', 'crit', null])
  assert.deepEqual(coloured(w, 'big'), [['crit', '$10.00']])
  w.take(); await type(w, 'costWarn', '4'); assert.equal(read()[0], 'warn')
  await w.toggle({ alertContext: true }); await type(w, 'ctxPctCrit', '20'); assert.equal(read()[3], 'crit')
  assert.deepEqual(w.take(), [])
  assert.deepEqual([w.store.prefs.costWarn, w.store.prefs.ctxPctCrit], [4, 20])
})

test('alerts alone fetch only what they need; the bar needs no line', async () => {
  const none = { ...OFF, health: true, alertTime: false, alertCold: false, alertContext: false }
  const stats = { a: warm(3000, { context_length: 1_000_000, context_tokens: 400_000 }) }
  const w = boot({ rows: ['a'], stats, prefs: none }); w.sessions[0].estimated_cost_usd = 20
  await w.ready(); await w.advance(60_000)
  assert.deepEqual([w.take(), w.timers.size], [[], 0])
  await w.toggle({ alertCost: true })
  assert.deepEqual([w.take(), bar(w, 'a')], [['list:default'], 'crit'])
  await w.toggle({ alertCost: false, alertContext: true })
  assert.deepEqual([w.take(), bar(w, 'a'), w.timers.size], [['list:default', 'stats:a'], 'crit', 0], 'no countdown for a size alert')
  assert.ok(!item(w, 'a').hasAttribute('data-has-extras') && item(w, 'a').lastElementChild.className === 'portal-row-action')
})

test('line: only the tripped reading is coloured, a tick writes only the countdown text, removed on dispose', async () => {
  const stats = { a: warm(200), b: warm(0) }
  const w = boot({ rows: ['a', 'b'], stats, prefs: { health: true } }); await w.ready()
  assert.deepEqual([coloured(w, 'a'), coloured(w, 'b')], [[['crit', `${TIMER}3m`]], [['crit', '\uf2dc\u2009cold']]])
  w.paints = w.writes = 0
  await w.advance(15_000)
  assert.deepEqual([w.paints, w.writes], [0, 0], 'nothing changes inside a minute')
  await w.advance(10_000)
  assert.deepEqual([w.paints, w.writes, texts(w, 'a')[1]], [0, 1, `${TIMER}2m`])
  w.disposers.forEach(f => f()); assert.equal(w.document.querySelectorAll('[data-extras-line]').length, 0)
})

test('upgrade: fields no longer used are dropped and each chat is asked once for its window size', async () => {
  const first = boot(); await first.ready()
  const chats = structuredClone(first.store.chats)
  Object.values(chats).forEach(c => { delete c.ctx; delete c.max; c.unused = 3 })
  chats.gone = { unused: 1 }
  const w = boot({ store: { chats } }); await w.ready()
  assert.deepEqual(w.take(), ['list:default', 'stats:live', 'stats:cold', 'stats:none'])
  assert.doesNotMatch(JSON.stringify(w.store.chats), /unused|gone/)
  const next = boot({ store: w.store }); await next.ready()
  assert.deepEqual(next.take(), ['list:default', 'stats:live'])
})

test('restart: only changed and live chats are asked again; a kept live cache shows no old countdown', async () => {
  const first = boot({ prefs: { health: true } }); await first.ready(); first.take()
  assert.deepEqual(Object.keys(first.store.chats), ['live', 'cold', 'none'])
  assert.equal(first.store.chats.live.until, undefined)
  const w = boot({ prefs: { health: true }, store: first.store }); await w.frame()
  assert.deepEqual(w.state().slice(-3).map(s => s.slice(3)), [[null, `${HIT}75%`], ['cold', `${SEP}${HIT}33%`], [null, null]])
  await w.ready()
  assert.deepEqual(w.take(), ['list:default', 'stats:live'])
  assert.deepEqual(w.state(), first.state())
  const next = boot({ store: first.store }); next.sessions[1].message_count++; await next.ready()
  assert.deepEqual(next.take(), ['list:default', 'stats:live', 'stats:cold'])
  next.sessions.pop(); next.sessions[1].message_count++; await next.advance(30_000)
  let n = 0
  next.store = new Proxy(next.store, { set: (o, k, v) => { n++; o[k] = v; return true } })
  await next.advance(120_000); assert.equal(n, 0, 'nothing changed, nothing written')
})

test('MEASURE: 40 chats, 3 live', async () => {
  const rows = Array.from({ length: 40 }, (_, i) => `c${i}`)
  const stats = Object.fromEntries(rows.map((id, i) => [id, { prompt_cache_warm_until: i < 3 ? T0 / 1000 + 3000 : 0, prompt_tokens: 100, cache_read_tokens: 90, context_length: 1_000_000, context_tokens: 200_000 }]))
  const w = await ready({ rows, stats, prefs: { health: true } }); w.sessions.forEach(s => { s.estimated_cost_usd = 6 })
  const m = { startupRequests: w.take().length }
  const again = await ready({ rows, stats, prefs: { health: true }, store: w.store })
  m.restartRequests = again.take().length; m.storedBytes = JSON.stringify(w.store.chats).length
  w.writes = 0; w.paints = 0; w.quiet = true
  await w.advance(300_000)
  m.requestsPer5min = w.take().length; m.writesPer5min = w.writes; m.fullScansPer5min = w.paints
  const p = w.document.querySelector('#transcript p')
  w.writes = 0; let scans = 0; let ms = 0
  for (let i = 0; i < 300; i++) {
    p.firstChild.data += ' token'
    if (i % 5 === 0) p.parentNode.append(w.document.createElement('p'))
    await settle()
    scans += w.frames.size
    const t = performance.now(); const f = [...w.frames.values()]; w.frames.clear(); f.forEach(x => x()); ms += performance.now() - t
  }
  m.repaintsPer300StreamFrames = scans; m.writesStreaming = w.writes; m.jsdomMsStreaming = Math.round(ms)
  console.table(m)
  assert.equal(m.repaintsPer300StreamFrames, 0)
  assert.equal(m.restartRequests, 4, 'the list and the three live chats')
  assert.equal(m.writesPer5min, 15, 'one per live chat per minute')
  assert.equal(m.requestsPer5min, 0, 'nothing reported, nothing asked')
})

test('context alert: a share of each chat\'s own window; an unknown window trips nothing', async () => {
  const of = (context_tokens, context_length) => warm(3000, { context_tokens, context_length })
  const w = boot({ rows: ['small', 'big', 'unsized'], stats: { small: of(70_000, 200_000), big: of(70_000, 1_000_000), unsized: of(900_000, 0) }, prefs: { health: true } })
  await w.ready()
  assert.deepEqual(['small', 'big', 'unsized'].map(id => bar(w, id)), ['crit', null, null])
})

test('refresh: only on a reported change, at most once per 30 s', async () => {
  const w = boot(); await w.ready(); w.quiet = true; w.take()
  const lists = () => w.take().filter(c => c.startsWith('list:')).length
  await w.advance(120_000); assert.equal(lists(), 0, 'quiet gateway')
  w.emit(); await w.advance(0); assert.equal(lists(), 1, 'at once after a quiet spell')
  for (let i = 0; i < 14; i++) { w.emit(); await w.advance(2000) }
  assert.equal(lists(), 0, 'a burst waits')
  await w.advance(2000); assert.equal(lists(), 1, 'then refreshes once')
  await w.advance(60_000); assert.equal(lists(), 0)
})

test('a reconnect refreshes once', async () => {
  const w = boot(); await w.ready(); w.quiet = true; await w.advance(60_000); w.take()
  w.ready_.forEach(f => f()); await w.advance(0)
  assert.equal(w.take().filter(c => c.startsWith('list:')).length, 1)
})

// Requests wait until the returned function is called.
const holdRequests = w => { let go; w.hold = new Promise(r => { go = r }); return async () => { w.hold = null; go(); await w.ready() } }

test('a report during a refresh is not lost', async () => {
  const w = boot(); await w.ready(); w.quiet = true; await w.advance(60_000); w.take()
  const release = holdRequests(w)
  w.emit(); await w.advance(31_000)
  assert.deepEqual(w.take(), ['list:default'])
  w.emit(); await w.advance(0); await release(); w.take()
  await w.advance(30_000)
  assert.equal(w.take()[0], 'list:default')
})

test('rows added while requests are open: one list, each chat asked once, no refresh afterwards', async () => {
  const w = boot({ rows: ['live', 'cold'] }); w.quiet = true
  w.sessions.push({ id: 'none', message_count: 1 }, { id: 'late', message_count: 1 }); w.stats.late = w.stats.live
  const add = id => w.document.querySelector('#full .portal-project-chats').insertAdjacentHTML('beforeend', rowHtml(id))
  const lists = holdRequests(w); await w.ready(); add('none'); await w.ready(); await lists()
  const asked = w.take()
  assert.deepEqual(asked.sort(), ['list:default', 'stats:cold', 'stats:live', 'stats:none'])
  w.sessions[1].message_count++
  const stats = holdRequests(w); add('late'); await w.ready(); w.document.querySelector('#full').append(''); await w.ready()
  assert.deepEqual(w.take(), ['stats:late'], 'the last list already had it')
  await stats(); await w.advance(120_000)
  assert.deepEqual(w.take(), [])
})

test('a chat that changed while its row was out of the sidebar is asked when the row is back', async () => {
  const w = boot({ rows: ['live', 'cold'] }); await w.ready()
  const row = item(w, 'cold'), box = row.parentNode; row.remove()
  w.sessions[1].message_count++; w.stats.cold = { ...w.stats.live }
  await w.advance(30_000); w.quiet = true
  assert.deepEqual(w.take().slice(3), ['list:default', 'stats:live'])
  box.append(row); await w.ready()
  assert.deepEqual([w.take(), readLine(row)[0]], [['stats:cold'], 'live'])
})

test('a start with the list unavailable keeps the stored answers', async () => {
  const first = boot(); await first.ready()
  for (const how of ['listFails', 'listErrors']) {
    const w = boot({ store: first.store }); w.quiet = true; w[how] = true; await w.ready()
    assert.deepEqual(Object.keys(w.store.chats), ['live', 'cold', 'none'], how)
    w[how] = false; w.take(); await w.advance(60_000); w.emit(); await w.advance(0)
    assert.deepEqual(w.take(), ['list:default', 'stats:live'], how)
  }
})

test('answers of an agent that is collapsed for a whole start are kept', async () => {
  const both = rowHtml('live') + rowHtml('cold', 'other')
  const first = boot({ html: both }); await first.ready()
  const mid = boot({ html: rowHtml('live'), store: first.store }); mid.sessions = [mid.sessions[0]]; await mid.ready()
  const w = boot({ html: both, store: mid.store }); await w.ready()
  assert.deepEqual(w.take(), ['list:default', 'list:other', 'stats:live'])
})

test('an unsent draft is asked once, and again when it is listed', async () => {
  const fail = { draft: 'not_found' }
  const w = boot({ fail }); w.document.querySelector('#full .portal-project-chats').insertAdjacentHTML('beforeend', rowHtml('draft'))
  await w.ready(); assert.ok(w.take().includes('stats:draft'))
  await w.advance(90_000); assert.ok(!w.take().includes('stats:draft'))
  delete fail.draft; w.stats.draft = w.stats.live; w.sessions.push({ id: 'draft', message_count: 1 })
  await w.advance(30_000)
  assert.equal(readLine(item(w, 'draft'))[0], 'live')
})

test('one agent\'s failing list does not ask about the other agents\' chats', async () => {
  const w = boot({ html: rowHtml('live') + rowHtml('cold') + rowHtml('none', 'other') }); await w.ready(); w.take()
  w.listFails = 'other'; await w.advance(30_000)
  assert.deepEqual(w.take(), ['list:default', 'list:other', 'stats:live', 'stats:none'])
})

test('a row key of an unknown shape is left alone', async () => {
  const w = boot({ html: rowHtml('live') + '<div class="portal-session-item" data-session-key=\'["x"]\'></div><div class="portal-session-item" data-session-key="x"></div>' })
  await w.ready(); await w.ready()
  assert.deepEqual(w.take(), ['list:default', 'stats:live'])
})

test('what counts as a change: messages, activity, model, cache clock, the gateway\'s own agent', async () => {
  const w = boot(); await w.ready()
  for (const [field, value] of [['message_count', 99], ['last_active', 2], ['model', 'n'], ['prompt_cache_clock', '{}']]) {
    w.take(); w.sessions[1][field] = value; await w.advance(30_000)
    assert.deepEqual(w.take(), ['list:default', 'stats:live', 'stats:cold'], field)
  }
  w.home = 'other'; await w.advance(30_000)
  assert.equal(w.take().length, 4)
})

test('each request names the chat\'s agent; a compressed chat is found by its first id', async () => {
  const w = boot({ html: rowHtml('live', 'work') }); w.sessions = [{ id: 'tip', _lineage_root_id: 'live', message_count: 1, estimated_cost_usd: 3 }]
  await w.ready(); assert.deepEqual([w.take(), w.profiles], [['list:work', 'stats:live'], ['work']])
  assert.match(w.document.querySelector('[data-extras-line]').textContent, /\$3\.00$/)
  await w.advance(30_000); w.take(); w.stats.live = w.stats.cold; await w.advance(30_000); w.take()
  await w.advance(30_000); assert.deepEqual(w.take(), ['list:work'], 'cold and listed: not asked')
})

test('an open request is not repeated, unless the chat changed since', async () => {
  const w = boot(); await w.ready(); w.quiet = true; await w.advance(60_000); w.take()
  const list = w.sessions; let go; const wait = new Promise(r => { go = r })
  list[0].message_count++; w.holdStats = wait
  w.emit(); await w.advance(0); assert.deepEqual(w.take(), ['list:default', 'stats:live'])
  w.emit(); await w.advance(31_000); assert.deepEqual(w.take(), ['list:default'])
  list[0].message_count++; w.emit(); await w.advance(31_000); assert.deepEqual(w.take(), ['list:default', 'stats:live'])
  w.holdStats = null; go(); await w.ready()
})

test('a countdown wakes the page once a minute', async () => {
  const w = boot(); await w.ready(); w.quiet = true; w.framesRun = 0
  await w.advance(300_000); assert.equal(w.framesRun, 5)
})

test('dispose cancels a waiting refresh, stops one under way and frees the page', async () => {
  const w = boot(); await w.ready(); w.quiet = true
  const click = () => { const e = new w.MouseEvent('click', { bubbles: true, cancelable: true }); w.document.querySelector('#empty .portal-project-row').dispatchEvent(e); return e.defaultPrevented }
  assert.ok(click()); w.emit(); assert.equal(w.timers.size, 2, 'countdown and refresh')
  w.disposers.forEach(f => f()); assert.equal(w.timers.size, 0)
  w.take(); w.document.dispatchEvent(new w.Event('visibilitychange')); await settle()
  assert.deepEqual([click(), w.take()], [false, []])
  const v = boot(); const release = holdRequests(v); await v.ready(); v.disposers.forEach(f => f()); await release()
  assert.deepEqual(v.take(), ['list:default'])
})

test('hit rate: at most 100%, alert on a live cache only; a limit box ignores what is not a number above 0', async () => {
  const stats = { over: warm(3000, { cache_read_tokens: 120 }), low: warm(3000, { cache_read_tokens: 60 }), cold: warm(0, { cache_read_tokens: 10 }) }
  const w = boot({ rows: Object.keys(stats), stats, prefs: { health: true, alertHit: true, alertCold: false } }); await w.ready()
  assert.equal(texts(w, 'over').at(-1), `${HIT}100%`)
  assert.deepEqual(Object.keys(stats).map(id => bar(w, id)), [null, 'warn', null])
  for (const bad of ['', '0', '-3', 'x']) await type(w, 'hitWarn', bad)
  assert.equal(fields(w).flatMap(c => c.props.children ?? []).find(c => c.key === 'hitWarn').props.children[1].props.defaultValue, 70)
})

const archiveRow = (id, { actions = true, row = '' } = {}) => `<div class="portal-session-item" ${actions ? 'data-actions=""' : ''} data-session-key='${key(id)}'><div class="portal-session-row" ${row}><button class="portal-session-open">t</button></div>${actions ? '<button class="portal-row-action">m</button>' : ''}</div>`
const buttoned = w => [...w.document.querySelectorAll('[data-extras-archive]')].map(b => JSON.parse(b.parentElement.getAttribute('data-session-key'))[2])

test('archive button: added beside the menu, sends Alt+Shift+click, removed when switched off', async () => {
  const w = boot({ html: archiveRow('live'), prefs: { archiveButton: true } }); await w.ready()
  const $ = s => w.document.querySelector(s)
  const seen = []
  $('#full .portal-session-item').addEventListener('click', e => seen.push([e.target.className, e.altKey, e.shiftKey]))
  assert.deepEqual(buttoned(w), ['live'])
  $('[data-extras-archive] .codicon-archive').dispatchEvent(new w.MouseEvent('click', { bubbles: true }))
  assert.deepEqual(seen, [['portal-session-open', true, true]])
  await w.toggle({ archiveButton: false })
  assert.equal($('[data-extras-archive], [data-extras-archive-row]'), null)
  await w.toggle({ archiveButton: true })
  assert.deepEqual(buttoned(w), ['live'])
  w.disposers.forEach(f => f())
  assert.equal($('[data-extras-archive], [data-extras-archive-row]'), null)
})

const labels = w => [...w.document.querySelectorAll('[data-extras-archive]')].map(b => [JSON.parse(b.parentElement.getAttribute('data-session-key'))[2], b.getAttribute('aria-label')])
const showArchived = async (w, on) => {
  w.dom.window.localStorage.setItem('hermes.desktop.sidebarShowArchived', String(on))
  w.document.querySelector('.portal-sidebar').append(w.document.createElement('div')); await w.ready()
}

test('archive button: none on draft or ambiguous rows; Unarchive on a marked archived row', async () => {
  const html = archiveRow('live') + archiveRow('draft', { row: 'data-provisional="true"' }) + archiveRow('twin', { actions: false }) + archiveRow('gone', { row: 'data-archived="true"' })
  const w = boot({ html, prefs: { archiveButton: true } }); await w.ready()
  assert.deepEqual(labels(w), [['live', 'Archive'], ['gone', 'Unarchive']])
  assert.equal(w.document.querySelector('[data-extras-archive][title]'), null)
})

test('archive button: Unarchive in the Archived view, restores by the same click, relabels on leaving', async () => {
  const w = boot({ html: archiveRow('live'), prefs: { archiveButton: true } }); await w.ready()
  const button = w.document.querySelector('[data-extras-archive]')
  const seen = []
  w.document.querySelector('#full .portal-session-open').addEventListener('click', e => seen.push([e.altKey, e.shiftKey]))
  await showArchived(w, true)
  assert.deepEqual(labels(w), [['live', 'Unarchive']])
  button.click()
  assert.deepEqual(seen, [[true, true]])
  await showArchived(w, false)
  assert.deepEqual(labels(w), [['live', 'Archive']])
  assert.equal(w.document.querySelector('[data-extras-archive]'), button, 'the same button')
})

const lineAndBar = w => [...w.document.querySelectorAll('#full .portal-session-item')].map(e => [!!e.querySelector('[data-extras-line]'), e.hasAttribute('data-has-extras'), e.getAttribute('data-session-health')])
const BARE = [false, false, null]

test('archived rows have no line or bar, in the Archived view and marked outside it; others keep theirs', async () => {
  const w = boot({ prefs: { health: true, alertCost: true } }); w.sessions.forEach(s => { s.estimated_cost_usd = 20 }); await w.ready()
  const before = lineAndBar(w)
  assert.ok(before.every(([line, lined, bar]) => line && lined && bar === 'crit'))
  await showArchived(w, true)
  assert.deepEqual(lineAndBar(w), [BARE, BARE, BARE])
  assert.equal(w.timers.size, 0, 'no countdown for archived rows')
  await showArchived(w, false)
  assert.deepEqual(lineAndBar(w), before)
  const row = item(w, 'live').firstElementChild
  row.setAttribute('data-archived', 'true'); row.append(w.document.createElement('span')); await w.ready()
  assert.deepEqual(lineAndBar(w), [BARE, ...before.slice(1)])
  row.removeAttribute('data-archived'); row.lastChild.remove(); await w.ready()
  assert.deepEqual(lineAndBar(w), before)
})

test('archived rows ask nothing, marked or in the view; leaving the view asks', async () => {
  const w = boot({ html: archiveRow('live', { row: 'data-archived="true"' }) + archiveRow('cold', { row: 'data-archived="true"' }) })
  await w.ready(); await w.advance(120_000)
  assert.deepEqual([w.take(), w.timers.size], [[], 0])
  const v = boot(); v.dom.window.localStorage.setItem('hermes.desktop.sidebarShowArchived', 'true')
  await v.ready(); await v.advance(120_000)
  assert.deepEqual(v.take(), [])
  await showArchived(v, false)
  assert.deepEqual(v.take(), ['list:default', 'stats:live', 'stats:cold', 'stats:none'])
})

test('a change reported in the Archived view is read once active rows are back', async () => {
  const w = boot(); await w.ready(); w.quiet = true; await w.advance(60_000)
  await showArchived(w, true); w.take()
  w.stats.cold = w.stats.live; w.sessions[1].prompt_cache_clock = 2
  w.emit(); await w.advance(60_000)
  assert.deepEqual(w.take(), [], 'nothing asked in the view')
  await showArchived(w, false)
  assert.deepEqual(w.take(), ['list:default', 'stats:live', 'stats:cold'])
  assert.equal(readLine(w.document.querySelectorAll('#full .portal-session-item')[1])[0], 'live')
  await showArchived(w, true); await showArchived(w, false)
  assert.deepEqual(w.take(), [], 'only once')
})

test('tooltip: the app\'s bubble after 200 ms, at once while warm, gone on leave, click, Escape, row removal and dispose', async () => {
  const w = boot({ html: archiveRow('live') + archiveRow('cold', { row: 'data-archived="true"' }), prefs: { ...OFF, archiveButton: true } }); await w.ready(); w.quiet = true
  const [a, b] = w.document.querySelectorAll('[data-extras-archive]')
  const tips = () => [...w.document.querySelectorAll('[data-slot="tooltip-content"]')].map(e => [e.querySelector('.tooltip-bubble-label').textContent, e.classList.contains('tooltip-bubble'), !!e.querySelector('[data-slot="tooltip-arrow"]')])
  const fire = (el, type) => el.dispatchEvent(new w.MouseEvent(type))
  fire(a, 'mouseenter'); await w.advance(199); assert.deepEqual(tips(), [])
  await w.advance(1); assert.deepEqual(tips(), [['Archive', true, true]])
  w.document.querySelector('#full .portal-project-chats').insertAdjacentHTML('beforeend', archiveRow('late')); await w.ready()
  assert.equal(tips().length, 1, 'another row arriving leaves it open')
  fire(a, 'mouseleave'); assert.deepEqual(tips(), [])
  fire(b, 'mouseenter'); assert.deepEqual(tips(), [['Unarchive', true, true]], 'warm')
  w.document.dispatchEvent(new w.dom.window.KeyboardEvent('keydown', { key: 'Escape' })); assert.deepEqual(tips(), [])
  await w.advance(300); fire(a, 'mouseenter'); assert.deepEqual(tips(), [], 'cold again')
  fire(a, 'mouseleave'); await w.advance(500); assert.deepEqual(tips(), [], 'left before the delay')
  fire(a, 'mouseenter'); await w.advance(200); a.click(); assert.deepEqual(tips(), [])
  fire(a, 'mouseenter'); await w.advance(200); a.parentElement.remove(); await w.ready(); assert.deepEqual(tips(), [])
  fire(b, 'mouseenter'); await w.advance(200); assert.equal(tips().length, 1); w.disposers.forEach(f => f()); assert.deepEqual(tips(), [])
})

test('archive button CSS: mouse only, none beside a messaging badge, padding held while the menu is open', () => {
  const css = boot({ prefs: { archiveButton: true } }).css()
  const [outside, mouse] = css.split('@media (hover: hover) and (pointer: fine) {')
  assert.match(outside, /\[data-extras-archive\] \{ display: none; \}\s*$/)
  assert.match(mouse, /:has\(\.portal-session-source-badge\) > \.portal-row-action\[data-extras-archive\] \{ display: none; \}/)
  assert.match(mouse, /:not\(:has\(\.portal-session-source-badge\)\):is\([^{]*:has\(\.portal-row-action\[data-state='open'\]\)\) > \.portal-session-row:not\(\[data-extras-archive-row='Archive'\] > \[data-working='true'\]\) \{ padding-inline-end: 4rem; \}/)
})

test('archive button: hidden with its title padding while the row is working; Unarchive stays', async () => {
  const html = archiveRow('live') + archiveRow('gone', { row: 'data-archived="true"' })
  const w = boot({ html, prefs: { archiveButton: true } }); await w.ready()
  const mouse = w.css().split('@media (hover: hover) and (pointer: fine) {')[1]
  const rules = [...mouse.matchAll(/^ {2}(\S[^{]*?) \{([^}]*)\}/gm)]
  const applies = (el, declaration) => rules.some(([, selector, body]) => body.includes(declaration) && el.matches(selector))
  // per row, menu open: [button hidden, title padded for it]
  const seen = () => [...w.document.querySelectorAll('#full .portal-session-item')].map(item => {
    item.setAttribute('data-state', 'open')
    return [applies(item.querySelector('[data-extras-archive]'), 'display: none'), applies(item.firstElementChild, 'padding-inline-end')]
  })
  const work = on => w.document.querySelectorAll('#full .portal-session-row').forEach(row => on ? row.setAttribute('data-working', 'true') : row.removeAttribute('data-working'))
  assert.deepEqual(seen(), [[false, true], [false, true]])
  work(true)
  assert.deepEqual(seen(), [[true, false], [false, true]])
  work(false)
  assert.deepEqual(seen(), [[false, true], [false, true]])
})

test('row buttons sit on the title line, not across the info line', () => {
  assert.match(boot().css(), /> \.portal-row-action \{ top: auto; bottom: 0\.5rem;/)
})

test('settings: alerts nest under the health bar', async () => {
  const w = boot({ prefs: { health: true } }); await w.ready()
  const alerts = () => w.page.render().props.children.find(c => c?.key === 'alerts')
  assert.ok(alerts().props.children.some(c => c?.key === 'alertCold'))
  await w.toggle({ health: false }); assert.ok(!alerts())
})


test('disposed while stats are in flight: no write, no timer, no request', async () => {
  const w = boot(); await w.ready(); w.quiet = true; await w.advance(60_000)
  w.sessions[1].message_count++; w.stats.cold = w.stats.live
  const list = holdRequests(w)
  w.emit(); await w.advance(31_000)
  w.emit(); await w.advance(0) // reported during the refresh
  let go; w.holdStats = new Promise(r => { go = r }); await list(); w.take()
  let writes = 0
  w.store = new Proxy(w.store, { set: (o, k, v) => { writes++; o[k] = v; return true } })
  w.disposers.forEach(f => f()); w.holdStats = null; go(); await w.ready()
  const timers = w.timers.size
  await w.advance(60_000)
  assert.deepEqual([writes, timers, w.take()], [0, 0, []])
})

test('hidden while the list is pending: no stats until the window returns', async () => {
  const w = boot(); w.quiet = true
  const release = holdRequests(w); await w.ready()
  w.hidden = true; await release()
  assert.deepEqual(w.take(), ['list:default'])
  w.hidden = false; w.document.dispatchEvent(new w.Event('visibilitychange')); await w.ready()
  assert.deepEqual(w.take(), ['list:default', 'stats:live', 'stats:cold', 'stats:none'])
})

test('a chat gone from the list drops out of storage, and a row still showing it keeps its reading unasked', async () => {
  const w = boot(); await w.ready(); w.take()
  const [cold] = w.sessions.splice(1, 1)
  await w.advance(60_000)
  assert.deepEqual(Object.keys(w.store.chats), ['live', 'none'])
  assert.deepEqual(w.take(), ['list:default', 'stats:live', 'list:default', 'stats:live'])
  assert.equal(readLine(item(w, 'cold'))[0], 'cold')
  w.sessions.push(cold); await w.advance(30_000)
  assert.deepEqual(Object.keys(w.store.chats), ['live', 'cold', 'none'])
  assert.deepEqual(w.take(), ['list:default', 'stats:live'])
})
