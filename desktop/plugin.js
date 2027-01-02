// Empty sidebar projects, if switched on: no count, no chevron, no "+ New chat" row, no expanding.
// Projects with chats sort to the top. Each chat shows a line above its title: prompt cache icon
// (flame if live, snowflake if cold), cache time left, cache hit %, context size, cost so far.
// A chat that trips an alert gets a yellow or red left edge bar, and that reading the same colour.
// Cost is the chat list's figure, which excludes background calls (compression, titles, etc.).
// With compression.in_place false, compression moves a chat to a new session and the server
// reports only the first segment's cost.
// Relies on internal class names; if an app update renames them, rows simply return.
import { atom, host, Input, ToggleRow, useValue } from '@hermes/plugin-sdk'
import { jsx } from 'react/jsx-runtime'

const EMPTY = 'data-empty-project'
const CHATS = 'data-has-chats'
const LINED = 'data-has-extras' // on a chat with a line
const LINE = 'data-extras-line' // the line itself
const HEALTH = 'data-session-health' // warn or crit, on a chat and on the readings that tripped
const ROW = '.portal-session-item[data-session-key]'
const ARCHIVE = 'data-extras-archive'
const ARCHIVED = Object.freeze({ seen: null }) // an archived row's chat: no readings, nothing to ask
// The app's own tooltip classes and timing (its `Tip`), for a button React does not render.
const TIP = 'tooltip-bubble pointer-events-none z-(--z-over-modal) w-fit select-none bg-foreground px-2 py-1 text-[0.6875rem] font-medium leading-[1.4] text-background'
const TIP_DELAY = 200
const TIP_WARM = 300 // hovering again this soon after a tip closed opens at once

// key, label, description and, for an alert with limits, their [yellow, red] keys and defaults
const SETTINGS = [
  ['hideEmpty', 'Quiet empty projects', 'Hide the count, chevron and "+ New chat", and block expanding.'],
  ['archiveButton', 'Archive button', 'An archive or unarchive button beside the menu when hovering a session.'],
  ['sortChats', 'Projects with sessions first', 'Sort them above empty projects.'],
  ['blueCount', 'Blue session counts', "Use the theme blue for each project's session count."],
  ['cacheIcons', 'Cache icons', 'Flame for a live prompt cache, snowflake for a cold one.'],
  ['cacheTimer', 'Cache timer', 'Time left before a live prompt cache goes cold.'],
  ['cacheHit', 'Cache hit rate', "Share of each session's prompt tokens read from cache."],
  ['contextSize', 'Context size', 'Tokens in each session\'s context, when known.'],
  ['cost', 'Cost so far', "Each session's estimated or billed cost. Excludes background calls. With compression.in_place off, stops at the first compression."],
  ['health', 'Health bar', 'Yellow or red left edge on a session that trips an alert below, with that reading in the same colour.'],
  ['alertTime', 'Alert on cache time left', 'Bar when under, in minutes.', { timeWarn: 10, timeCrit: 5 }],
  ['alertHit', 'Alert on cache hit rate', 'Bar when under, in %, on a live cache.', { hitWarn: 70, hitCrit: 50 }],
  ['alertContext', 'Alert on context size', "Bar when at or over, in % of the model's context window.", { ctxPctWarn: 15, ctxPctCrit: 30 }],
  ['alertCost', 'Alert on cost', 'Bar when at or over, in dollars.', { costWarn: 5, costCrit: 10 }],
  ['alertCold', 'Alert on cold cache', 'Red bar when the prompt cache is cold.']
]
// Quieting empty projects takes controls away, so it is opt-in. The hit rate alert starts off (new
// chats are naturally low), and so does the cost alert.
const OFF_BY_DEFAULT = ['hideEmpty', 'alertHit', 'alertCost']
const DEFAULTS = Object.assign({}, ...SETTINGS.map(([key, , , limits]) => ({ [key]: !OFF_BY_DEFAULT.includes(key), ...limits })))

const STYLES = {
  hideEmpty: `
[${EMPTY}] .portal-project-chevron, .portal-project-group:not([${CHATS}]) .portal-project-count { visibility: hidden; }
[${EMPTY}] .portal-project-chats { display: none; }
[${EMPTY}] .portal-project-row { cursor: default; }`,
  // It also carries the app's .portal-row-action class: same look, hover reveal and no row drag.
  // Mouse only: on touch it would cover the menu. None beside a messaging badge: the padding would
  // move the badge and put the button where it was. No Archive (and no padding for it) while the
  // app marks the row `data-working`: a live turn, including one waiting for input. Unarchive stays.
  archiveButton: `
.portal-sidebar .portal-row-action[${ARCHIVE}] { display: none; }
@media (hover: hover) and (pointer: fine) {
  .portal-sidebar .portal-row-action[${ARCHIVE}] { display: grid; place-items: center; width: 1.75rem; inset-inline-end: 2.125rem; }
  .portal-sidebar [${ARCHIVE}] > .codicon { font-size: 1rem; line-height: 1; }
  .portal-sidebar .portal-session-item:has(.portal-session-source-badge) > .portal-row-action[${ARCHIVE}] { display: none; }
  .portal-sidebar .portal-session-row[data-working='true'] ~ .portal-row-action[${ARCHIVE}][aria-label='Archive'] { display: none; }
  .portal-session-item[${ARCHIVE}-row]:not(:has(.portal-session-source-badge)):is(:hover, :has(:focus-visible), [data-state='open'], :has(.portal-row-action[data-state='open'])) > .portal-session-row:not([${ARCHIVE}-row='Archive'] > [data-working='true']) { padding-inline-end: 4rem; }
}`,
  sortChats: `
.portal-project-import-banner { order: -2; }
.portal-project-group[${CHATS}] { order: -1; }`,
  blueCount: `
[${CHATS}] .portal-project-count { color: var(--portal-text-brand); }`
}

// The line is one appended span with a child per reading, so the row (status mark, title, age) keeps
// the app's layout. The row is static so the app's hover/selected fill stretches over the whole item.
const ITEM = `.portal-session-item[${LINED}]`
const DETAILS = `
${ITEM} { flex-wrap: wrap; align-items: baseline; padding-block: 0.5rem; isolation: isolate; }
${ITEM} > .portal-session-row { order: 2; flex: 1 0 100%; min-height: 0; position: static; isolation: auto; }
/* The app opens a chat from its row only. The row's hover fill already spans the item, behind
   everything in it: let it take clicks, and let clicks on the line through to it. */
${ITEM} > .portal-session-row::before { pointer-events: auto; cursor: pointer; }
/* The app centres its row buttons on the item, which lands on the line: keep them on the title. */
${ITEM} > .portal-row-action { top: auto; bottom: 0.5rem; height: var(--portal-sidebar-row-line); transform: none; }
[${LINE}] {
  order: 1; flex: 1 0 100%; white-space: pre; overflow: hidden; text-overflow: ellipsis; pointer-events: none; color: var(--ui-text-tertiary);
  font-family: 'JetBrainsMono Nerd Font Propo', 'JetBrainsMono Nerd Font', 'Symbols Nerd Font';
  font-size: 0.6875rem;
  line-height: var(--portal-sidebar-row-line);
  text-align: center;
}
[${LINE}] > :not(:first-child)::before { content: ' \u2022 '; color: var(--ui-text-tertiary); }
[${HEALTH}='warn'] { --extras-alert: var(--ui-yellow); }
[${HEALTH}='crit'] { --extras-alert: var(--ui-red); }
[${LINE}] > [${HEALTH}] { color: var(--extras-alert); }
.portal-session-item[${HEALTH}]::before {
  content: ''; position: absolute; inset: 0; pointer-events: none;
  border-radius: 0.5rem; box-shadow: inset 2px 0 0 var(--extras-alert);
}`

const css = prefs => Object.keys(STYLES).map(key => (prefs[key] ? STYLES[key] : '')).join('') + DETAILS
const cacheAlerting = p => p.health && (p.alertTime || p.alertHit || p.alertCold)
// Readings that need each chat's `session.stats`, and those the chat list alone can give.
const wantsStats = p => p.cacheIcons || p.cacheTimer || p.cacheHit || p.contextSize || cacheAlerting(p) || (p.health && p.alertContext)
const wantsList = p => wantsStats(p) || p.cost || (p.health && p.alertCost)
const now = () => Date.now() / 1000

function clock(seconds) {
  const m = Math.floor(seconds / 60)
  return m < 1 ? '<1m' : m < 60 ? `${m}m` : `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}m`
}

// Saves only a usable number, so a half-typed or empty box keeps the last limit.
function limit(prefs, name, text, save) {
  return jsx('label', {
    className: 'flex items-center gap-2 text-xs',
    children: [
      jsx('span', { children: text }, 'text'),
      jsx(Input, {
        className: 'w-20',
        defaultValue: prefs[name],
        min: 1,
        type: 'number',
        onChange: event => {
          const value = Number(event.target.value)
          value > 0 && save({ [name]: value })
        }
      }, 'input')
    ]
  }, name)
}

// Write only on change: an unchanged row costs no style or layout work.
function put(el, name, value) {
  if (el.getAttribute(name) !== value) {
    value === null ? el.removeAttribute(name) : el.setAttribute(name, value)
  }
}

// In the Archived view the app lists archived chats only and leaves them unmarked: read its saved
// filter. Elsewhere (a search) it marks the archived ones.
function archivedView() {
  try {
    return window.localStorage.getItem('hermes.desktop.sidebarShowArchived') === 'true'
  } catch {
    return false
  }
}

const archived = (row, view) => view || !!row.firstElementChild?.hasAttribute('data-archived')

// One bubble at a time, above the button (below if there is no room), as the app's `Tip` places it.
// The SDK's `Tip` is a React component, and a plugin has no react-dom to mount it in this button.
function tooltip() {
  let anchor, bubble, timer
  let closed = -Infinity

  const hide = () => {
    clearTimeout(timer)
    anchor = undefined
    if (bubble) {
      bubble.remove()
      bubble = undefined
      closed = Date.now()
      document.removeEventListener('keydown', escape, true)
      window.removeEventListener('scroll', scrolled, true)
    }
  }
  const escape = event => event.key === 'Escape' && hide()
  const scrolled = event => event.target.contains?.(anchor) && hide()

  const show = () => {
    if (bubble || !anchor?.isConnected) {
      return
    }
    bubble = document.body.appendChild(document.createElement('div'))
    bubble.className = TIP
    bubble.setAttribute('data-slot', 'tooltip-content')
    bubble.style.cssText = 'position: fixed; left: 0; top: 0;'
    const text = bubble.appendChild(document.createElement('div'))
    text.className = 'tooltip-bubble-label'
    text.textContent = anchor.getAttribute('aria-label')
    bubble.insertAdjacentHTML('beforeend', '<svg aria-hidden="true" data-slot="tooltip-arrow" width="10" height="5" viewBox="0 0 10 5" style="position: absolute"><path d="M0 0h10L5.7 4.3a1 1 0 0 1-1.4 0Z"></path></svg>')
    const at = anchor.getBoundingClientRect()
    const { offsetWidth: width, offsetHeight: height } = bubble
    const middle = at.left + at.width / 2
    const left = Math.max(12, Math.min(middle - width / 2, window.innerWidth - width - 12))
    const above = at.top - height - 10 >= 12 // 5px gap and the 5px arrow
    bubble.setAttribute('data-side', above ? 'top' : 'bottom')
    bubble.style.left = `${left}px`
    bubble.style.top = `${above ? at.top - height - 10 : at.bottom + 10}px`
    const arrow = bubble.lastChild.style
    arrow.left = `${middle - left - 5}px`
    arrow[above ? 'top' : 'bottom'] = '100%'
    arrow.transform = above ? '' : 'rotate(180deg)'
    document.addEventListener('keydown', escape, true)
    window.addEventListener('scroll', scrolled, true)
  }

  const open = (button, delay) => {
    hide()
    anchor = button
    delay ? (timer = setTimeout(show, delay)) : show()
  }

  return {
    hide,
    // A row that leaves takes its button without a mouseleave.
    prune: () => anchor && !anchor.isConnected && hide(),
    attach(button) {
      button.addEventListener('mouseenter', () => open(button, Date.now() - closed < TIP_WARM ? 0 : TIP_DELAY))
      button.addEventListener('mouseleave', hide)
      button.addEventListener('focus', () => button.matches(':focus-visible') && open(button, 0))
      button.addEventListener('blur', hide)
      button.addEventListener('click', hide)
    }
  }
}

// The app has no plugin call for archiving, so this sends its own Alt+Shift+click to the row, which
// archives, or restores an archived chat. Rows without a menu (ambiguous) or unsent (draft) ignore
// that, so they get no button.
function archiveButton(row, on, isArchived, tip) {
  const want = on && row.hasAttribute('data-actions') && !row.firstElementChild?.hasAttribute('data-provisional')
  const label = want ? (isArchived ? 'Unarchive' : 'Archive') : null
  if (label === row.getAttribute(`${ARCHIVE}-row`)) {
    return
  }
  let button = row.querySelector(`:scope > [${ARCHIVE}]`)
  button && tip.hide() // its text is about to go stale; a row getting its first button leaves the tip be
  if (!want) {
    button?.remove()
  } else {
    if (!button) {
      button = row.appendChild(document.createElement('button'))
      button.type = 'button'
      button.className = 'portal-row-action'
      button.setAttribute(ARCHIVE, '')
      button.appendChild(document.createElement('i')).className = 'codicon codicon-archive'
      tip.attach(button)
      button.addEventListener('click', event => {
        event.stopPropagation()
        row.querySelector('.portal-session-open')?.dispatchEvent(new window.MouseEvent('click', { altKey: true, shiftKey: true, bubbles: true }))
      })
    }
    button.setAttribute('aria-label', label)
  }
  put(row, `${ARCHIVE}-row`, label)
}

// One span per reading, reused, so a tick only changes the countdown's text.
function draw(line, parts) {
  parts.forEach(([text, level], i) => {
    const span = line.children[i] ?? line.appendChild(document.createElement('span'))
    const node = span.firstChild ?? span.appendChild(document.createTextNode(''))
    if (node.data !== text) {
      node.data = text
    }
    put(span, HEALTH, level || null)
  })
  while (line.children.length > parts.length) {
    line.lastChild.remove()
  }
}

// [profile, chat id]
function owner(row) {
  try {
    return JSON.parse(row.getAttribute('data-session-key')).slice(1)
  } catch {
    return []
  }
}

export default {
  id: 'hermes-sidebar-extras',
  name: 'hermes-sidebar-extras',
  description:
    'Prompt cache state, time left, hit rate, context size and cost on each session; projects with sessions first, optionally quieter empty projects. No LLM calls.',
  register(ctx) {
    const prefs = atom({ ...DEFAULTS, ...ctx.storage.get('prefs', {}) })
    const style = document.createElement('style')
    style.textContent = css(prefs.get())
    document.head.append(style)

    ctx.registerSettingsPage?.({
      id: 'settings',
      title: 'hermes-sidebar-extras',
      icon: 'list-filter',
      render: function Settings() {
        const current = useValue(prefs)

        const setting = ([key, label, description, limits]) => [
          jsx(ToggleRow, { checked: current[key], description, label, onChange: on => update({ [key]: on }) }, key),
          limits && jsx('div', {
            className: 'flex gap-6 pb-3',
            children: Object.keys(limits).map((name, i) => limit(current, name, i ? 'Red' : 'Yellow', update))
          }, `${key}-limits`)
        ]
        // The alerts sit indented under the health bar, and only while it is on.
        const isAlert = ([key]) => key.startsWith('alert')

        return jsx('div', {
          children: [
            ...SETTINGS.filter(s => !isAlert(s)).flatMap(setting),
            current.health && jsx('div', {
              style: { paddingInlineStart: '1.5rem' },
              children: SETTINGS.filter(isAlert).flatMap(setting)
            }, 'alerts')
          ]
        })
      }
    })

    // chat id -> { profile, rev, asked, asking, missing, seen, until, live, hit, ctx, max, cost };
    // `rev` changes when the chat does. Answers are kept between starts, so a start asks only about
    // chats that changed or were live. `cost` comes with every list, so it is not kept.
    const chats = new Map(Object.entries(ctx.storage.get('chats', {})))
    let saved = JSON.stringify(Object.fromEntries(chats))
    // An answer kept without a window size (0 is unknown) predates it: ask once more.
    chats.forEach(c => c.max === undefined && delete c.asked)
    const chat = id => chats.get(id) ?? chats.set(id, {}).get(id)
    // `seen` is the `rev` last looked at with the row in the sidebar, null if the chat had none.
    const unseen = c => c.seen !== (c.rev ?? null)
    const sidebars = document.getElementsByClassName('portal-sidebar')
    let sidebar, frame, tick, dirty, polling, disposed, queued, again, missed, polled = 0
    const listed = new Set() // profiles whose list has arrived in this run
    const lines = new WeakMap() // row -> its line
    let buttons = false // whether rows may hold archive buttons
    const tip = tooltip()
    let rows = [] // [row, its chat]: all after a scan, then those with a running countdown
    const all = selector => [...(sidebar?.querySelectorAll(selector) ?? [])]

    const fetchList = async profile => {
      try {
        const { sessions, errors } = await host.listPersistedSessions(null, { profile, limit: 500 })
        if (errors?.length) {
          throw new Error(errors[0].error) // an unreadable store answers with an empty list
        }
        for (const c of chats.values()) if (c.profile === profile) c.gone = true // until listed below
        // The socket's home is part of `rev`: chats it could not find are asked again if it moves.
        const home = host.state?.gatewayProfile?.get()
        for (const s of sessions) {
          const rev = [home, s.message_count, s.last_active, s.model, s.prompt_cache_clock].join('|')
          const cost = s.actual_cost_usd ?? s.estimated_cost_usd
          for (const id of [s.id, s._lineage_root_id].filter(Boolean)) {
            Object.assign(chat(id), { rev, cost, gone: false })
          }
        }
        listed.add(profile)
      } catch (error) {
        console.warn('hermes-sidebar-extras: chat list unavailable', profile, error)
        return profile
      }
    }

    // Chats that no list of this run had drop out: they were deleted or archived. Those of a profile
    // not listed in this run stay. A live cache may be extended or dropped while the app is
    // closed, so its end is not kept: it shows once asked again.
    const save = () => {
      const keep = {}
      for (const [id, { profile, rev, gone, asked, until, live, hit, ctx: tokens, max }] of chats) {
        if (asked && !gone && (rev || (profile && !listed.has(profile)))) {
          keep[id] = { profile, asked, until: live ? undefined : until, live, hit, ctx: tokens, max }
        }
      }
      const text = JSON.stringify(keep)
      if (text !== saved) {
        saved = text
        ctx.storage.set('chats', keep)
      }
    }

    const fetchStats = async id => {
      const c = chat(id)
      const { rev, profile } = c // as of the request, so a change while it is in flight asks again
      const asking = c.asking = { rev }
      try {
        const s = (await host.request('session.stats', { session_id: id, ...(profile && { profile }) })) ?? {}
        const { prompt_tokens: prompt, cache_read_tokens: read, prompt_cache_warm_until: until } = s
        // The gateway answers 0 once it holds no agent for the chat: keep the last size known.
        Object.assign(c, { asked: rev ?? c.asked, until, live: until > now(), ctx: s.context_tokens || c.ctx || 0, max: s.context_length || c.max || 0 })
        if (prompt > 0 && read >= 0) {
          c.hit = Math.min(100, Math.round((read / prompt) * 100))
        }
        schedule()
      } catch (error) {
        if (/not_found/.test(error?.message)) {
          // Final until the chat changes, or is listed if it was not; other errors retry.
          Object.assign(c, { asked: rev ?? c.asked, missing: !rev, ctx: c.ctx || 0, max: c.max || 0 })
        }
        console.warn('hermes-sidebar-extras: cache state unavailable', id, error)
      }
      if (c.asking === asking) {
        c.asking = undefined
      }
    }

    // One list per profile gives the costs and tells which chats changed. Only those, and live
    // caches (a keep-alive extends them, a model switch ends them), get their own request.
    // With `added`, only rows that are new, or changed while out of the sidebar, are looked at, and
    // only a profile whose last list lacks one of them is listed again.
    const poll = async added => {
      if (polling || document.hidden || !wantsList(prefs.get())) {
        again ||= polling && !added // the scan after the lists finds rows added meanwhile
        return
      }
      const view = archivedView()
      const owners = all(ROW).filter(row => !archived(row, view)).map(owner).filter(([, id]) => id && (!added || unseen(chat(id))))
      if (!added) {
        missed = !owners.length // a change no active row could take up, as in the Archived view
      }
      const profiles = new Set(owners.filter(([, id]) => !(added && chat(id).rev)).map(([profile]) => profile))
      let failed = []
      if (profiles.size) {
        polled = Date.now()
        polling = true
        failed = await Promise.all([...profiles].filter(Boolean).map(fetchList))
        polling = false
        schedule()
      }
      if (disposed) {
        return
      }
      owners.forEach(([profile, id]) => Object.assign(chat(id), { seen: chat(id).rev ?? null, profile }))
      const due = ({ profile, rev, asked, asking, live, missing }) =>
        !(asking && asking.rev === rev) && (live || (rev ? asked !== rev || failed.includes(profile) : !missing))
      if (wantsStats(prefs.get()) && !document.hidden) {
        await Promise.all([...new Set(owners.map(([, id]) => id))].filter(id => due(chat(id))).map(fetchStats))
      }
      if (disposed) {
        return
      }
      save()
      if (again) {
        again = false
        changed()
      }
    }

    // The gateway says when sessions change, as often as every 2 s while an agent writes: act at
    // once after a quiet spell, otherwise once when 30 s have passed since the last refresh.
    const changed = () => {
      queued ||= setTimeout(() => {
        queued = 0
        poll()
      }, Math.max(0, polled + 30000 - Date.now()))
    }

    // Returns whether the row has a countdown or cold change still to come.
    const paintRow = ([row, c]) => {
      const show = prefs.get()
      const known = typeof c.until === 'number'
      const left = known ? c.until - now() : 0
      const warm = left > 0
      // An unknown reading compares false, so it trips nothing.
      const level = (on, crit, warn) => show.health && on && (crit ? 'crit' : warn && 'warn')
      const cold = level(show.alertCold, known && !warm)
      const time = warm && level(show.alertTime, left < show.timeCrit * 60, left < show.timeWarn * 60)
      const hit = warm && level(show.alertHit, c.hit < show.hitCrit, c.hit < show.hitWarn)
      // Size and cost matter on a cold chat too: that is what the next message pays for.
      const share = c.max > 0 ? (c.ctx / c.max) * 100 : undefined
      const size = level(show.alertContext, share >= show.ctxPctCrit, share >= show.ctxPctWarn)
      const cost = level(show.alertCost, c.cost >= show.costCrit, c.cost >= show.costWarn)
      const levels = [cold, time, hit, size, cost]
      const parts = [
        show.cacheIcons && known && [warm ? '\uf490\u2009live' : '\uf2dc\u2009cold', cold],
        show.cacheTimer && warm && [`\uf520\u2009${clock(left)}`, time],
        show.cacheHit && c.hit !== undefined && [`\u{f00e8}\u2009${c.hit}%`, hit],
        show.contextSize && c.ctx > 0 && [`\u{f036a}\u2009${Math.max(1, Math.round(c.ctx / 1000))}k`, size],
        show.cost && c.cost >= 0.005 && [`$${c.cost.toFixed(2)}`, cost]
      ].filter(Boolean)
      let line = lines.get(row)
      if (parts.length && !line) {
        line = row.appendChild(document.createElement('span'))
        line.setAttribute(LINE, '')
        lines.set(row, line)
      }
      if (parts.length) {
        draw(line, parts)
      } else if (line) {
        line.remove()
        lines.delete(row)
      }
      put(row, LINED, parts.length ? '' : null)
      put(row, HEALTH, levels.includes('crit') ? 'crit' : levels.includes('warn') ? 'warn' : null)
      return warm && (show.cacheIcons || show.cacheTimer || cacheAlerting(show))
    }

    const scan = () => {
      for (const group of all('.portal-project-group')) {
        const count = group.querySelector('.portal-project-count')?.textContent.trim()
        // A draft, session, loading line or "load older" button all count as content.
        const empty = prefs.get().hideEmpty && count === '0' && !group.querySelector('.portal-project-chats > :not(.portal-project-empty-new)')
        put(group, EMPTY, empty ? '' : null)
        put(group, CHATS, Number.parseInt(count, 10) > 0 ? '' : null)
      }
      const items = all(ROW)
      const view = archivedView()
      const archive = prefs.get().archiveButton
      if (archive || buttons) {
        items.forEach(row => archiveButton(row, archive, archived(row, view), tip))
        buttons = archive
      }
      rows = items.map(row => [row, owner(row)[1]]).filter(([, id]) => id).map(([row, id]) => [row, archived(row, view) ? ARCHIVED : chat(id)])
      const back = missed && rows.some(([, c]) => c !== ARCHIVED)
      if (back || rows.some(([, c]) => unseen(c))) {
        poll(!back)
      }
    }

    // All painting happens here, at most once a frame. A hidden window gets no frames, so the
    // tick stops with it; with no live cache there is no tick at all. The tick sleeps until the next
    // live row crosses a whole minute, which is when its text, alert or live state can change.
    const paint = () => {
      frame = 0
      if (dirty) {
        dirty = false
        scan()
      }
      rows = rows.filter(paintRow)
      tip.prune()
      observer.takeRecords() // drops this paint's own writes: the app's were delivered before the frame
      clearTimeout(tick)
      tick = rows.length && setTimeout(requestPaint, Math.min(...rows.map(([, c]) => (c.until - now()) % 60)) * 1000 + 5)
    }
    const requestPaint = () => {
      frame ||= disposed ? 0 : requestAnimationFrame(paint)
    }
    const schedule = () => {
      dirty = true
      requestPaint()
    }
    const refresh = () => {
      schedule()
      poll()
    }
    const update = patch => {
      const before = prefs.get()
      prefs.set({ ...prefs.get(), ...patch })
      ctx.storage.set('prefs', prefs.get())
      style.textContent = css(prefs.get())
      schedule()
      if ([wantsStats, wantsList].some(wants => wants(prefs.get()) && !wants(before))) {
        poll()
      }
    }

    // The body is watched only for the sidebar mounting; text only inside the sidebar. A streaming
    // reply therefore costs a contains() check per DOM insertion and never a repaint.
    const attach = () => {
      sidebar = sidebars[0]
      if (sidebar) {
        observer.observe(sidebar, { attributeFilter: ['data-session-key'], characterData: true, childList: true, subtree: true })
      }
      return sidebar
    }
    const observer = new MutationObserver(records => {
      const before = sidebar
      if (before?.isConnected ? records.some(r => before.contains(r.target)) : attach() !== before) {
        schedule()
      }
    })
    observer.observe(document.body, { childList: true, subtree: true })
    attach()
    schedule()
    ctx.onEvent('sessions.changed', changed)
    ctx.onEvent('gateway.ready', changed) // after a reconnect: changes in between are not replayed
    document.addEventListener('visibilitychange', refresh)

    // Capture phase, so the row's own toggle handler never runs.
    const block = event => {
      if (prefs.get().hideEmpty && event.target.closest?.(`[${EMPTY}] .portal-project-row`)) {
        event.stopPropagation()
        event.preventDefault()
      }
    }
    window.addEventListener('click', block, true)

    ctx.onDispose(() => {
      disposed = true
      clearTimeout(queued)
      clearTimeout(tick)
      cancelAnimationFrame(frame)
      observer.disconnect()
      document.removeEventListener('visibilitychange', refresh)
      window.removeEventListener('click', block, true)
      style.remove()
      tip.hide()
      document.querySelectorAll(ROW).forEach(row => archiveButton(row, false, false, tip))
      document.querySelectorAll(`[${LINE}]`).forEach(el => el.remove())
      for (const name of [EMPTY, CHATS, LINED, HEALTH]) {
        document.querySelectorAll(`[${name}]`).forEach(el => el.removeAttribute(name))
      }
    })
  }
}
