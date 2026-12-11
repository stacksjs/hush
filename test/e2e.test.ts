import { HUSH_TRAY_ICONS } from '../src/brand'
import { mockBackgroundDelay } from '../test-utils/background-delay'
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Window } from 'very-happy-dom'

/**
 * End-to-end against the artifact that actually ships.
 *
 * Not the source — `dist/Hush.app/Contents/Resources/index.html`, the compiled
 * document with the real client bundle inlined. The unit tests cover the
 * controller against a mocked bridge; what they cannot catch is the template
 * and the bundle disagreeing: an id renamed in one and not the other, a
 * handler bound to an element that no longer exists, a build that silently
 * emitted the fallback source instead of a bundle. Every one of those produces
 * a green unit suite and an app that does nothing when you click it.
 *
 * Run `bun run build` first. Missing artifacts fail this suite.
 */

const BUNDLE_PATH = join(import.meta.dir, '..', 'dist', 'Hush.app', 'Contents', 'Resources', 'index.html')

const SHARING = {
  sharing: true,
  signals: { systemScreenShare: false, remoteSession: false, conferenceSharing: true, screenRecording: false },
  sources: [{ app: 'zoom.us', window: 'as_toolbar', kind: 'conference' }],
}

const IDLE = {
  sharing: false,
  signals: { systemScreenShare: false, remoteSession: false, conferenceSharing: false, screenRecording: false },
  sources: [],
}

interface Harness {
  window: any
  document: any
  calls: Array<{ ns: string, method: string, args: unknown[] }>
  files: Map<string, string>
  responses: Map<string, (...args: any[]) => unknown>
  text: (id: string) => string
  checked: (id: string) => boolean
  hidden: (id: string) => boolean
  click: (id: string) => void
  emitShare: (state: unknown) => void
  settle: () => Promise<void>
}

/**
 * Load the built document into a DOM, install a mock Craft bridge, and run the
 * client bundle against it — the same order WebKit does inside a Craft window.
 */
function boot(overrides: Record<string, (...args: any[]) => unknown> = {}): Harness {
  const html = readFileSync(BUNDLE_PATH, 'utf8')

  const window = new Window() as any
  const document = window.document
  document.write(html)

  const calls: Harness['calls'] = []
  const files = new Map<string, string>()
  const responses = new Map<string, (...args: any[]) => unknown>()

  // The bridge Craft injects, standing in for the native side. Auto-vivifies
  // namespaces so the bundle can reach any `craft.<ns>.<method>` it likes.
  window.craft = new Proxy({}, {
    get: (_t: unknown, ns: string) => new Proxy({}, {
      get: (_t2: unknown, method: string) => (...args: unknown[]) => {
        calls.push({ ns, method, args })
        const handler = responses.get(`${ns}:${method}`)
        return Promise.resolve(handler ? handler(...args) : undefined)
      },
    }),
  })

  responses.set('timers:sleep', mockBackgroundDelay)
  responses.set('shell:getEnv', () => '/Users/test')
  responses.set('fs:exists', (path: string) => files.has(String(path)))
  responses.set('fs:readFile', (path: string) => ({ data: files.get(String(path)) ?? '' }))
  responses.set('fs:writeFile', (path: string, data: string) => { files.set(String(path), String(data)) })
  responses.set('fs:mkdir', () => undefined)
  responses.set('focus:getStatus', () => ({ supported: true, authorization: 'authorized', isFocused: false }))
  responses.set('focus:listShortcuts', () => ['Hush Focus On', 'Hush Focus Off'])
  responses.set('focus:listShortcutsResult', () => ({ canList: true, shortcuts: ['Hush Focus On', 'Hush Focus Off'] }))
  responses.set('permissions:check', () => 'granted')
  responses.set('permissions:request', () => 'granted')
  responses.set('permissions:openSettings', () => undefined)
  responses.set('focus:setEnabled', () => ({ ok: true, strategy: 'shortcut', exitCode: 0 }))
  responses.set('screenSharing:getState', () => IDLE)
  responses.set('screenSharing:watch', () => ({ ok: true, intervalMs: 2000 }))
  responses.set('screenSharing:unwatch', () => ({ ok: true }))
  responses.set('notifications:show', () => undefined)
  responses.set('autoLaunch:isEnabled', () => false)

  // Applied before the bundle runs, so a test that needs a different native
  // answer gets it on the very first call rather than racing the boot sequence.
  for (const [key, handler] of Object.entries(overrides)) responses.set(key, handler)

  // Execute every compiled component and app bundle with this window's DOM
  // APIs, so shared controls hydrate with their actual shipped runtime.
  // Query parsed DOM script elements rather than regex-matching raw HTML so
  // inline runtime strings mentioning `<script>` tags are never misparsed.
  const scripts = [...document.querySelectorAll('script[data-stx-scoped]')]
  if (!scripts.length) throw new Error('No client bundle in the built document')
  for (const script of scripts) {
    if (script.hasAttribute('src')) throw new Error('Native app contains an external client script')
    const bundle = script.textContent ?? ''
    if (/^\s*import\s/m.test(bundle)) throw new Error('Client bundle contains an unresolved import')
    // Each app window has its own module registry, as it does in WebKit.
    // eslint-disable-next-line no-new-func
    const run = new Function('window', 'document', 'globalThis', 'CustomEvent', 'Event', 'setTimeout', 'clearTimeout', 'MutationObserver', 'ResizeObserver', 'requestAnimationFrame', bundle)
    run(window, document, window, window.CustomEvent, window.Event, window.setTimeout.bind(window), window.clearTimeout.bind(window), window.MutationObserver, window.ResizeObserver, window.requestAnimationFrame.bind(window))
  }

  const el = (id: string) => document.getElementById(id)

  return {
    window,
    document,
    calls,
    files,
    responses,
    text: id => (el(id)?.textContent ?? '').trim(),
    checked: id => Boolean(el(id)?.checked),
    hidden: id => Boolean(el(id)?.hidden),
    click: (id) => {
      const node = el(id)
      if (!node) throw new Error(`No element #${id} in the built document`)
      if (node.tagName === 'INPUT') node.checked = !node.checked
      node.dispatchEvent(new window.Event(node.tagName === 'INPUT' ? 'change' : 'click', { bubbles: true }))
    },
    emitShare: state => window.dispatchEvent(new window.CustomEvent('craft:screenSharing:change', { detail: state })),
    settle: async () => { for (let i = 0; i < 60; i++) await Promise.resolve() },
  }
}

function findCall(calls: Harness['calls'], ns: string, method: string) {
  return calls.find(c => c.ns === ns && c.method === method)
}

if (!existsSync(BUNDLE_PATH)) throw new Error('Build the app before running test:e2e.')

describe('Hush end to end (built bundle in a DOM)', () => {
  let h: Harness

  beforeEach(async () => {
    h = boot()
    await h.settle()
  })

  afterEach(() => {
    h?.window.close?.()
  })

  it('every control the bundle binds to exists in the document', () => {
    // The failure this catches is an id renamed on one side only, which leaves
    // a control that looks fine and does nothing.
    for (const id of [
      'app',
      'status',
      'focus-state',
      'sources',
      'setup',
      'recheck-shortcuts',
      'recording',
      'grant-recording',
      'focus-permission',
      'grant-focus',
      'accessibility',
      'grant-accessibility',
      'toggle-focus',
      'pref-automatic',
      'pref-keep',
      'pref-notify',
      'pref-login',
      'stat-sessions',
      'stat-total',
      'stat-average',
      'quit',
    ]) {
      expect(h.document.getElementById(id)).not.toBeNull()
    }
  })

  it('renders the idle state on boot', async () => {
    expect(h.text('status')).toBe('Not sharing')
    expect(h.text('focus-state')).toBe('Hush is idle')
    expect(h.checked('toggle-focus')).toBe(false)
    expect(h.hidden('sources')).toBe(true)
  })

  it('boots into an explicit checking state after an incomplete native read and recovers from the watcher', async () => {
    h.window.close()
    h = boot({ 'screenSharing:getState': () => { throw { message: 'Native UI is busy' } } })
    await h.settle()
    expect(h.document.getElementById('app').dataset.ready).toBe('true')
    expect(h.document.getElementById('app').dataset.sharing).toBe('unknown')
    expect(h.text('status')).toBe('Checking sharing status…')
    expect(h.text('readiness')).toBe('Checking…')
    expect(findCall(h.calls, 'focus', 'setEnabled')).toBeUndefined()
    expect(findCall(h.calls, 'screenSharing', 'watch')).toBeDefined()
    h.emitShare(IDLE)
    await h.settle()
    expect(h.text('status')).toBe('Not sharing')
    expect(h.text('readiness')).toBe('All set')
  })

  it('shows the native error message instead of coercing an error object into UI text', async () => {
    h.window.close()
    h = boot({
      'permissions:check': (permission: string) => permission === 'accessibility' ? 'denied' : 'granted',
      'permissions:request': () => { throw { message: 'macOS could not open sharing permissions.' } },
    })
    await h.settle()
    expect(h.hidden('accessibility')).toBe(false)
    h.click('grant-accessibility')
    await h.settle()
    expect(h.text('error')).toBe('macOS could not open sharing permissions.')
    expect(h.text('error')).not.toContain('[object Object]')
  })

  it('hides the setup panel when both shortcuts are installed', async () => {
    expect(h.hidden('setup')).toBe(true)
  })

  it('shows the setup panel and its instructions when a shortcut is missing', async () => {
    h = boot({ 'focus:listShortcutsResult': () => ({ canList: true, shortcuts: ['Hush Focus On'] }) })
    await h.settle()
    expect(h.hidden('setup')).toBe(false)
    expect(h.text('setup')).toContain('Hush Focus On')
    expect(h.text('setup')).toContain('Set Focus')
  })

  it('hides the Screen Recording prompt when the permission is granted', async () => {
    expect(h.hidden('recording')).toBe(true)
  })

  it('shows the Screen Recording prompt when it is not granted', async () => {
    h = boot({ 'permissions:check': () => 'denied' })
    await h.settle()
    expect(h.hidden('recording')).toBe(false)
    expect(h.text('recording')).toContain('Screen Recording')
  })

  it('requests tab-capture permission only from its explicit setup control', async () => {
    h = boot({ 'permissions:check': (name: string) => name === 'accessibility' ? 'denied' : 'granted' })
    await h.settle()
    expect(h.hidden('accessibility')).toBe(false)
    expect(findCall(h.calls, 'permissions', 'request')).toBeUndefined()
    h.click('grant-accessibility')
    await h.settle()
    expect(findCall(h.calls, 'permissions', 'request')?.args).toEqual(['accessibility'])
    expect(h.hidden('accessibility')).toBe(true)
  })

  it('shows no setup prompt when the sandbox cannot enumerate shortcuts', async () => {
    h = boot({ 'focus:listShortcutsResult': () => ({ canList: false, shortcuts: [] }) })
    await h.settle()
    expect(h.hidden('setup')).toBe(true)
  })

  it('reflects preference defaults in the checkboxes', async () => {
    expect(h.checked('pref-automatic')).toBe(true)
    expect(h.checked('pref-keep')).toBe(false)
    expect(h.checked('pref-notify')).toBe(true)
    expect(h.checked('pref-login')).toBe(false)
  })

  it('uses labelled native switches and refreshes login state when the popover opens', async () => {
    expect(h.document.getElementById('pref-login').getAttribute('role')).toBe('switch')
    expect(h.document.querySelector('label[for="pref-login"]')?.textContent).toContain('Launch at login')
    h.responses.set('autoLaunch:isEnabled', () => true)
    h.responses.set('focus:getStatus', () => ({ supported: true, authorization: 'authorized', isFocused: true }))
    h.window.dispatchEvent(new h.window.CustomEvent('craft:window:focus'))
    await h.settle()
    expect(h.checked('pref-login')).toBe(true)
    expect(h.text('focus-state')).toBe('Your existing Focus is on')
    expect(h.checked('toggle-focus')).toBe(true)
    expect(h.document.getElementById('toggle-focus').disabled).toBe(true)
    expect(findCall(h.calls, 'focus', 'setEnabled')).toBeUndefined()
  })

  it('dismisses with Escape without quitting or stopping detection', async () => {
    h.window.dispatchEvent(new h.window.KeyboardEvent('keydown', { key: 'Escape' }))
    await h.settle()
    expect(findCall(h.calls, 'window', 'hide')).toBeDefined()
    expect(findCall(h.calls, 'app', 'quit')).toBeUndefined()
    expect(findCall(h.calls, 'screenSharing', 'unwatch')).toBeUndefined()
  })

  it('renders statistics rather than the placeholder', async () => {
    expect(h.text('stat-sessions')).toBe('0')
    expect(h.text('stat-total')).toBe('0s')
    expect(h.text('stat-average')).toBe('0s')
  })

  it('reacts to a share starting: status, sources, dot state and Focus', async () => {
    h.emitShare(SHARING)
    await h.settle()
    // The activation delay is 1s by default, so nothing should have fired yet.
    expect(findCall(h.calls, 'focus', 'setEnabled')).toBeUndefined()
    expect(h.text('status')).toBe('Sharing in zoom.us')
    expect(h.document.getElementById('app').dataset.sharing).toBe('true')
    expect(h.hidden('sources')).toBe(false)
    expect(h.text('sources')).toContain('zoom.us')
    expect(h.text('sources')).toContain('as_toolbar')

    // Craft emits changes only. A steady share supplies no second event.
    await new Promise(r => setTimeout(r, 1100))
    await h.settle()

    const call = findCall(h.calls, 'focus', 'setEnabled')
    expect(call).toBeDefined()
    expect(call!.args[0]).toBe(true)
    expect(h.text('focus-state')).toBe('Focus is on')
    expect(h.checked('toggle-focus')).toBe(true)
    expect(h.document.getElementById('app').dataset.engaged).toBe('true')
  })

  it('counts the session and shows it in the statistics panel', async () => {
    h.emitShare(SHARING)
    await h.settle()
    await new Promise(r => setTimeout(r, 1100))
    await h.settle()
    expect(h.text('stat-sessions')).toBe('1')
  })

  it('clears back to idle when the share ends', async () => {
    h.emitShare(SHARING)
    await h.settle()
    h.emitShare(IDLE)
    await h.settle()
    expect(h.text('status')).toBe('Not sharing')
    expect(h.document.getElementById('app').dataset.sharing).toBe('false')
    expect(h.hidden('sources')).toBe(true)
  })

  it('toggling Focus by hand drives the bridge and updates the UI', async () => {
    h.click('toggle-focus')
    await h.settle()

    const call = findCall(h.calls, 'focus', 'setEnabled')
    expect(call).toBeDefined()
    expect(call!.args[0]).toBe(true)
    expect(h.text('focus-state')).toBe('Focus is on')
    expect(h.text('stat-sessions')).toBe('1')
  })

  it('changing a preference persists it and keeps the checkbox in sync', async () => {
    h.click('pref-keep')
    await h.settle()

    expect(h.checked('pref-keep')).toBe(true)
    const written = [...h.files.entries()].find(([k]) => k.endsWith('preferences.json'))
    expect(written).toBeDefined()
    expect(JSON.parse(written![1]).keepEnabledAfterSharing).toBe(true)
  })

  it('turning off automatic activation stops a share from engaging Focus', async () => {
    h.click('pref-automatic')
    await h.settle()
    expect(h.checked('pref-automatic')).toBe(false)
    expect(h.text('hero-title')).toBe('Automatic Focus is paused.')

    h.emitShare(SHARING)
    await h.settle()
    expect(h.text('hero-title')).toBe('Sharing in manual mode.')
    await new Promise(r => setTimeout(r, 1100))
    await h.settle()

    expect(findCall(h.calls, 'focus', 'setEnabled')).toBeUndefined()
    expect(h.text('focus-state')).toBe('Hush is idle')
  })

  it('the re-check button asks the bridge again', async () => {
    const count = () => h.calls.filter(c => c.ns === 'focus' && c.method === 'listShortcutsResult').length
    const before = count()
    h.click('recheck-shortcuts')
    await h.settle()
    const after = count()
    expect(after).toBeGreaterThan(before)
  })

  it('quit stops watching before it quits', async () => {
    h.click('quit')
    await h.settle()
    expect(findCall(h.calls, 'screenSharing', 'unwatch')).toBeDefined()
    expect(findCall(h.calls, 'app', 'quit')).toBeDefined()
  })

  it('surfaces a failed Shortcut instead of claiming Focus is on', async () => {
    h = boot({ 'focus:setEnabled': () => ({ ok: false, exitCode: 1, error: 'shortcut not found' }) })
    await h.settle()

    h.click('toggle-focus')
    await h.settle()

    expect(h.text('focus-state')).toBe('Hush is idle')
    expect(h.checked('toggle-focus')).toBe(false)
    // Setup guidance comes back, because a missing shortcut is what this
    // almost always means.
    expect(h.hidden('setup')).toBe(false)
  })

  it('updates the menu bar tray icon and tooltip dynamically across idle, sharing, and active states', async () => {
    const iconCalls = () => h.calls.filter(c => c.ns === 'tray' && c.method === 'setIcon').map(c => c.args[0])
    const tooltipCalls = () => h.calls.filter(c => c.ns === 'tray' && c.method === 'setTooltip').map(c => c.args[0])

    expect(iconCalls().at(-1)).toBe(HUSH_TRAY_ICONS.idle)
    expect(tooltipCalls().at(-1)).toBe('Hush — a little peace of mind')

    h.emitShare(SHARING)
    await h.settle()
    expect(iconCalls().at(-1)).toBe(HUSH_TRAY_ICONS.sharing)
    expect(tooltipCalls().at(-1)).toBe('Hush — Sharing in zoom.us')

    await new Promise(r => setTimeout(r, 1100))
    await h.settle()
    expect(iconCalls().at(-1)).toBe(HUSH_TRAY_ICONS.active)
    expect(tooltipCalls().at(-1)).toBe('Hush — Focus on · Sharing in zoom.us')
  })

  it('handles native tray right-click menu actions for Focus, preferences, and clean quit', async () => {
    expect(findCall(h.calls, 'tray', 'setMenu')).toBeDefined()

    h.window.dispatchEvent(new h.window.CustomEvent('craft:tray:menuAction', { detail: { action: 'toggle-focus' } }))
    await h.settle()
    expect(h.text('focus-state')).toBe('Focus is on')

    h.window.dispatchEvent(new h.window.CustomEvent('craft:tray:menuAction', { detail: { action: 'toggle-automatic' } }))
    await h.settle()
    expect(h.checked('pref-automatic')).toBe(false)

    h.window.dispatchEvent(new h.window.CustomEvent('craft:tray:menuAction', { detail: { action: 'hush-quit' } }))
    await h.settle()
    expect(findCall(h.calls, 'screenSharing', 'unwatch')).toBeDefined()
    expect(findCall(h.calls, 'app', 'quit')).toBeDefined()
  })

  it('allows dismissing errors and clears them after the next successful action', async () => {
    h.window.close()
    h = boot({
      'permissions:check': (permission: string) => permission === 'accessibility' ? 'denied' : 'granted',
      'permissions:request': () => { throw { message: 'Temporary permission error.' } },
    })
    await h.settle()
    h.click('grant-accessibility')
    await h.settle()
    expect(h.hidden('error-banner')).toBe(false)
    expect(h.text('error')).toBe('Temporary permission error.')

    h.click('dismiss-error')
    await h.settle()
    expect(h.hidden('error-banner')).toBe(true)
    expect(h.text('error')).toBe('')
  })

  it('tracks installed vs missing shortcuts, copies names, and opens Shortcuts', async () => {
    h.window.close()
    h = boot({ 'focus:listShortcutsResult': () => ({ canList: true, shortcuts: ['Hush Focus On'] }) })
    await h.settle()

    expect(h.hidden('setup')).toBe(false)
    expect(h.document.getElementById('shortcut-step-on').dataset.installed).toBe('true')
    expect(h.document.getElementById('shortcut-step-off').dataset.installed).toBe('false')

    h.click('copy-shortcut-off')
    await h.settle()
    expect(findCall(h.calls, 'clipboard', 'writeText')?.args).toEqual(['Hush Focus Off'])

    h.click('open-shortcuts')
    await h.settle()
    expect(findCall(h.calls, 'shell', 'openExternal')?.args).toEqual(['shortcuts://'])
  })

  it('toggles Focus with Cmd+Shift+F keyboard shortcut', async () => {
    h.window.dispatchEvent(new h.window.KeyboardEvent('keydown', { key: 'f', metaKey: true, shiftKey: true }))
    await h.settle()
    expect(h.text('focus-state')).toBe('Focus is on')
    expect(h.hidden('session-elapsed')).toBe(false)
  })

  it('configures timing delays and custom shortcut names from the settings drawer', async () => {
    const drawer = h.document.getElementById('advanced-settings')
    expect(drawer.hasAttribute('open')).toBe(false)
    h.window.dispatchEvent(new h.window.KeyboardEvent('keydown', { key: ',', metaKey: true }))
    expect(drawer.hasAttribute('open')).toBe(true)

    const cooldown = h.document.getElementById('pref-deactivation-delay')
    cooldown.value = '10000'
    cooldown.dispatchEvent(new h.window.Event('change', { bubbles: true }))
    await h.settle()

    const onInput = h.document.getElementById('pref-shortcut-on')
    onInput.value = 'Quiet On'
    onInput.dispatchEvent(new h.window.Event('change', { bubbles: true }))
    await h.settle()

    const written = [...h.files.entries()].find(([k]) => k.endsWith('preferences.json'))
    expect(written).toBeDefined()
    const saved = JSON.parse(written![1])
    expect(saved.deactivationDelayMs).toBe(10000)
    expect(saved.focusOnShortcut).toBe('Quiet On')
  })

  it('requires two-step confirmation before resetting quiet-time statistics', async () => {
    expect(h.hidden('reset-stats')).toBe(true)

    h.click('toggle-focus')
    await h.settle()
    h.click('toggle-focus')
    await h.settle()
    expect(h.text('stat-sessions')).toBe('1')
    expect(h.hidden('reset-stats')).toBe(false)

    // First click arms confirmation without clearing yet.
    h.click('reset-stats')
    await h.settle()
    expect(h.text('reset-stats')).toBe('Confirm reset?')
    expect(h.text('stat-sessions')).toBe('1')

    // Second click resets statistics and hides the reset button.
    h.click('reset-stats')
    await h.settle()
    expect(h.text('stat-sessions')).toBe('0')
    expect(h.hidden('reset-stats')).toBe(true)
  })
})
