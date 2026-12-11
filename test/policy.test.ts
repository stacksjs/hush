import type { PolicyState, Preferences } from '../src/core/types'
import { describe, expect, it } from 'bun:test'
import { describe as describeState, evaluate, toggleManually } from '../src/core/policy'
import { DEFAULT_PREFERENCES } from '../src/core/preferences'
import { resolveHeroCopy } from '../src/core/presentation'
import { IDLE_TRAY_TOOLTIP, resolveTrayPresentation } from '../src/core/tray'
import { initialPolicyState } from '../src/core/types'

function prefs(overrides: Partial<Preferences> = {}): Preferences {
  return { ...DEFAULT_PREFERENCES, ...overrides }
}

/** Drive the policy over a series of (sharing, time) samples. */
function run(
  samples: Array<[boolean, number]>,
  p: Preferences,
  start: PolicyState = initialPolicyState(),
): { actions: string[], state: PolicyState } {
  let state = start
  const actions: string[] = []
  for (const [sharing, now] of samples) {
    const r = evaluate(sharing, p, state, now)
    state = r.state
    if (r.action !== 'none') actions.push(`${r.action}@${now}`)
  }
  return { actions, state }
}

describe('evaluate', () => {
  it('does nothing while nothing is happening', () => {
    const { actions, state } = run([[false, 0], [false, 1000], [false, 2000]], prefs())
    expect(actions).toEqual([])
    expect(state.engaged).toBe(false)
  })

  it('waits out the activation delay before enabling', () => {
    const p = prefs({ activationDelayMs: 1000 })
    const { actions } = run([[true, 0], [true, 500], [true, 1000]], p)
    expect(actions).toEqual(['enable@1000'])
  })

  it('ignores a share that disappears before the delay elapses', () => {
    const p = prefs({ activationDelayMs: 1000 })
    const { actions, state } = run([[true, 0], [true, 500], [false, 800], [false, 2000]], p)
    expect(actions).toEqual([])
    expect(state.engaged).toBe(false)
    expect(state.pending).toBeNull()
  })

  it('rides out a sharing toolbar that flickers mid-session', () => {
    // The case that makes a naive implementation unusable: switching which
    // window you share tears down and rebuilds the sharing control.
    const p = prefs({ activationDelayMs: 1000, deactivationDelayMs: 5000 })
    const { actions, state } = run([
      [true, 0],
      [true, 1000], // enable
      [false, 3000], // toolbar rebuilt — starts the deactivation clock
      [true, 4000], // back before the clock ran out
      [true, 9000],
    ], p)
    expect(actions).toEqual(['enable@1000'])
    expect(state.engaged).toBe(true)
  })

  it('disables once sharing has been clear for the deactivation delay', () => {
    const p = prefs({ activationDelayMs: 0, deactivationDelayMs: 5000 })
    const { actions } = run([[true, 0], [false, 1000], [false, 5000], [false, 6000]], p)
    expect(actions).toEqual(['enable@0', 'disable@6000'])
  })

  it('acts immediately when a delay is zero', () => {
    const p = prefs({ activationDelayMs: 0, deactivationDelayMs: 0 })
    const { actions } = run([[true, 0], [false, 10]], p)
    expect(actions).toEqual(['enable@0', 'disable@10'])
  })

  it('settles exactly on the delay boundary, not a tick later', () => {
    const p = prefs({ activationDelayMs: 2000 })
    const { actions } = run([[true, 0], [true, 2000]], p)
    expect(actions).toEqual(['enable@2000'])
  })

  it('never engages when automatic activation is off', () => {
    const p = prefs({ automaticallyEnable: false, activationDelayMs: 0 })
    const { actions, state } = run([[true, 0], [true, 10_000]], p)
    expect(actions).toEqual([])
    expect(state.engaged).toBe(false)
  })

  it('keeps Focus on after sharing ends when asked to', () => {
    const p = prefs({ activationDelayMs: 0, deactivationDelayMs: 0, keepEnabledAfterSharing: true })
    const { actions, state } = run([[true, 0], [false, 1000], [false, 60_000]], p)
    expect(actions).toEqual(['enable@0'])
    expect(state.engaged).toBe(true)
  })

  it('does not re-enable for a second share while already engaged', () => {
    const p = prefs({ activationDelayMs: 0, deactivationDelayMs: 0, keepEnabledAfterSharing: true })
    const { actions } = run([[true, 0], [false, 100], [true, 200], [true, 300]], p)
    expect(actions).toEqual(['enable@0'])
  })

  it('never disables a Focus it did not engage', () => {
    // Fresh state: Hush has engaged nothing. Sharing ending must produce no
    // action at all, or it would clear a Focus the user set themselves.
    const p = prefs({ deactivationDelayMs: 0 })
    const { actions } = run([[false, 0], [false, 1000]], p)
    expect(actions).toEqual([])
  })
})

describe('toggleManually', () => {
  it('acts immediately and takes ownership', () => {
    const r = toggleManually(initialPolicyState(), true)
    expect(r.action).toBe('enable')
    expect(r.state.engaged).toBe(true)
  })

  it('is a no-op when already in the requested state', () => {
    const r = toggleManually({ engaged: true, pending: null }, true)
    expect(r.action).toBe('none')
  })

  it('cancels a pending automatic transition rather than letting it override', () => {
    const state: PolicyState = { engaged: false, pending: { target: true, since: 0 } }
    const r = toggleManually(state, false)
    expect(r.state.pending).toBeNull()
    // Still emits the action so the caller re-asserts the off state.
    expect(r.action).toBe('disable')
  })

  it('a manually enabled Focus is still cleaned up when sharing ends', () => {
    const manual = toggleManually(initialPolicyState(), true)
    const p = prefs({ deactivationDelayMs: 0 })
    const { actions } = run([[false, 1000]], p, manual.state)
    expect(actions).toEqual(['disable@1000'])
  })
})

describe('describe', () => {
  it('names the sharing app', () => {
    expect(describeState(true, [{ app: 'zoom.us' }], true)).toBe('Sharing in zoom.us')
  })

  it('lists several apps readably and de-duplicates', () => {
    const sources = [{ app: 'zoom.us' }, { app: 'zoom.us' }, { app: 'Google Chrome' }]
    expect(describeState(true, sources, true)).toBe('Sharing in zoom.us and Google Chrome')
  })

  it('falls back when the source has no app name', () => {
    expect(describeState(true, [{ app: '' }], true)).toBe('Screen is being shared')
  })

  it('distinguishes a lingering Focus from an idle one', () => {
    expect(describeState(false, [], true)).toBe('Focus on — sharing ended')
    expect(describeState(false, [], false)).toBe('Not sharing')
  })
})

describe('resolveTrayPresentation', () => {
  const base = {
    sharingReadable: true,
    share: { sharing: false, sources: [] },
    engaged: false,
    systemFocus: false,
    status: 'Not sharing',
    prefs: { automaticallyEnable: true, keepEnabledAfterSharing: false },
  }

  it('uses the idle icon and tagline tooltip when quiet and not sharing', () => {
    const p = resolveTrayPresentation(base)
    expect(p.icon).toBe('idle')
    expect(p.tooltip).toBe(IDLE_TRAY_TOOLTIP)
    expect(p.menu.find(item => item.id === 'toggle-focus')?.label).toBe('Turn Focus On')
    expect(p.menu.find(item => item.id === 'toggle-focus')?.enabled).toBe(true)
  })

  it('switches to the sharing icon and live tooltip before Focus engages', () => {
    const p = resolveTrayPresentation({
      ...base,
      share: { sharing: true, sources: [{ app: 'Zoom', window: 'Share', kind: 'conference' }] },
      status: 'Sharing in Zoom',
    })
    expect(p.icon).toBe('sharing')
    expect(p.tooltip).toBe('Hush — Sharing in Zoom')
  })

  it('switches to the active icon and engaged tooltip when Focus is on', () => {
    const p = resolveTrayPresentation({
      ...base,
      share: { sharing: true, sources: [{ app: 'Zoom', window: 'Share', kind: 'conference' }] },
      engaged: true,
      systemFocus: true,
      status: 'Sharing in Zoom',
    })
    expect(p.icon).toBe('active')
    expect(p.tooltip).toBe('Hush — Focus on · Sharing in Zoom')
    expect(p.menu.find(item => item.id === 'toggle-focus')?.label).toBe('Turn Focus Off')
  })

  it('disables the Focus menu action when preserving a user-enabled Focus', () => {
    const p = resolveTrayPresentation({
      ...base,
      systemFocus: true,
      engaged: false,
    })
    const toggle = p.menu.find(item => item.id === 'toggle-focus')
    expect(toggle?.enabled).toBe(false)
    expect(toggle?.label).toBe('Your Focus Is Active')
  })
})

describe('resolveHeroCopy', () => {
  const base = {
    sharingReadable: true,
    share: { sharing: false, sources: [] },
    engaged: false,
    transitionPending: false,
    systemFocus: false,
    prefs: { automaticallyEnable: true },
  }

  it('communicates pending activation and post-share cooldown transitions clearly', () => {
    const activating = resolveHeroCopy({
      ...base,
      share: { sharing: true, sources: [{ app: 'Zoom', window: 'Share', kind: 'conference' }] },
      transitionPending: true,
    })
    expect(activating.title).toBe('Quieting down…')

    const cooling = resolveHeroCopy({
      ...base,
      engaged: true,
      transitionPending: true,
    })
    expect(cooling.eyebrow).toBe('Cooling down')
    expect(cooling.title).toBe('Returning to normal…')
  })

  it('distinguishes manual paused mode from ready and user-Focus preservation', () => {
    expect(resolveHeroCopy({ ...base, prefs: { automaticallyEnable: false } }).title).toBe('Automatic Focus is paused.')
    expect(resolveHeroCopy({
      ...base,
      share: { sharing: true, sources: [{ app: 'Zoom', window: 'Share', kind: 'conference' }] },
      prefs: { automaticallyEnable: false },
    }).title).toBe('Sharing in manual mode.')
    expect(resolveHeroCopy({
      ...base,
      share: { sharing: true, sources: [{ app: 'Zoom', window: 'Share', kind: 'conference' }] },
      systemFocus: true,
    }).title).toBe('Your Focus comes first.')
  })

  it('guides the user to finish setup when sharing starts with incomplete prerequisites', () => {
    const copy = resolveHeroCopy({
      ...base,
      share: { sharing: true, sources: [{ app: 'Zoom', window: 'Share', kind: 'conference' }] },
    })
    expect(copy.eyebrow).toBe('Setup needed')
    expect(copy.title).toBe('Finish setup to silence calls.')
  })
})
