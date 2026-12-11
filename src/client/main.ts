import type { HushState } from '../runtime/controller'
import { app, clipboard, nativeTray, nativeWindow, shell } from '@stacksjs/desktop/browser'
import { HUSH_TRAY_ICONS } from '../brand'
import { activeSessionSeconds, averageSessionSeconds, formatDuration } from '../core/statistics'
import { resolveTrayPresentation } from '../core/tray'
import { HushController } from '../runtime/controller'

/**
 * Bind the controller to the popover.
 *
 * The DOM is deliberately dumb: every element renders from a `HushState`
 * snapshot, and every control calls a controller method. There is no state in
 * the view, so the popover being closed or the webview reloading cannot leave
 * the app disagreeing with itself.
 */

const controller = new HushController()

function el<T extends HTMLElement>(id: string): T | null {
  return document.getElementById(id) as T | null
}

function setText(id: string, text: string): void {
  const node = el(id)
  if (node) node.textContent = text
}

function setChecked(id: string, checked: boolean): void {
  const node = el<HTMLInputElement>(id)
  if (node) node.checked = checked
}

function setSelectValue(id: string, ms: number): void {
  const node = el<HTMLSelectElement>(id)
  if (!node) return
  const raw = String(ms)
  if (![...node.options].some(opt => opt.value === raw)) {
    const custom = document.createElement('option')
    custom.value = raw
    custom.textContent = ms < 1000 ? `${ms}ms` : `${(ms / 1000).toFixed(ms % 1000 === 0 ? 0 : 1)}s`
    node.append(custom)
  }
  node.value = raw
}

function setInputValue(id: string, value: string): void {
  const node = el<HTMLInputElement>(id)
  if (node && document.activeElement !== node) node.value = value
}

function renderSessionElapsed(state: HushState): void {
  const pill = el('session-elapsed')
  if (!pill) return
  if (!state.engaged || state.stats.lastActivatedAt === null) {
    pill.hidden = true
    pill.textContent = ''
    return
  }
  const elapsed = activeSessionSeconds(state.stats, state.engaged, Date.now())
  pill.textContent = elapsed > 0 ? `Quiet · ${formatDuration(elapsed)}` : 'Quiet now'
  pill.hidden = false
}

function renderShortcutStep(key: 'on' | 'off', shortcutName: string, missing: string[]): void {
  const installed = !missing.includes(shortcutName)
  const step = el(`shortcut-step-${key}`)
  if (step) step.dataset.installed = String(installed)
  setText(`shortcut-check-${key}`, installed ? '✓' : '')
  setText(`shortcut-name-${key}`, `“${shortcutName}”`)
}

function render(state: HushState): void {
  const root = el('app')
  if (root) {
    root.dataset.sharing = state.sharingReadable ? String(state.share.sharing) : 'unknown'
    root.dataset.engaged = String(state.engaged)
    root.dataset.transitionPending = String(state.transitionPending)
  }

  setText('status', state.status)
  setText('focus-state', state.engaged ? 'Focus is on' : state.systemFocus === true ? 'Your existing Focus is on' : 'Hush is idle')
  const ready = state.shortcutsReady !== false && state.focusStatusReadable && state.screenRecording === 'granted' && state.accessibility === 'granted'
  const readiness = el('readiness')
  if (readiness) {
    readiness.textContent = !ready ? 'Setup needed' : state.sharingReadable ? 'All set' : 'Checking…'
    readiness.dataset.state = !ready ? 'setup' : !state.sharingReadable ? 'checking' : state.engaged ? 'engaged' : 'ready'
  }
  setText('hero-title', !state.sharingReadable ? 'Getting ready…' : state.engaged ? 'Enjoy a little quiet.' : state.share.sharing ? 'Your Focus comes first.' : 'Ready when you share.')
  setText('hero-description', !state.sharingReadable ? 'Checking your Mac’s sharing controls.' : state.engaged ? 'Notifications can wait. Be here, now.' : state.systemFocus === true ? 'Your existing Focus stays just as you left it.' : 'Your next call, without the interruptions.')
  setChecked('toggle-focus', state.engaged || state.systemFocus === true)
  const focusControl = el<HTMLInputElement>('toggle-focus')
  if (focusControl) {
    focusControl.disabled = state.systemFocus === true && !state.engaged
    focusControl.title = focusControl.disabled ? 'Change your existing Focus in Control Center.' : 'Turn Do Not Disturb on or off for this session.'
  }

  const sources = el('sources')
  if (sources) {
    sources.textContent = state.share.sources
      .map(s => (s.window ? `${s.app} — ${s.window}` : s.app))
      .join('\n')
    sources.hidden = !state.sharingReadable || state.share.sources.length === 0
  }

  // `unknown` — the sandbox cannot enumerate shortcuts — shows no prompt.
  // Nagging someone who has already finished setup is worse than silence.
  const setup = el('setup')
  if (setup) {
    setup.hidden = state.shortcutsReady !== false
    renderShortcutStep('on', state.prefs.focusOnShortcut, state.missingShortcuts)
    renderShortcutStep('off', state.prefs.focusOffShortcut, state.missingShortcuts)
  }

  const focusPermission = el('focus-permission')
  if (focusPermission) focusPermission.hidden = state.focusStatusReadable

  const recording = el('recording')
  if (recording) recording.hidden = state.screenRecording === 'granted'
  const accessibility = el('accessibility')
  if (accessibility) accessibility.hidden = state.accessibility === 'granted'

  setChecked('pref-automatic', state.prefs.automaticallyEnable)
  setChecked('pref-keep', state.prefs.keepEnabledAfterSharing)
  setChecked('pref-notify', state.prefs.showNotifications)
  setChecked('pref-login', state.prefs.launchAtLogin)

  setSelectValue('pref-activation-delay', state.prefs.activationDelayMs)
  setSelectValue('pref-deactivation-delay', state.prefs.deactivationDelayMs)
  setSelectValue('pref-detection-interval', state.prefs.detectionIntervalMs)
  setInputValue('pref-shortcut-on', state.prefs.focusOnShortcut)
  setInputValue('pref-shortcut-off', state.prefs.focusOffShortcut)

  const liveElapsed = activeSessionSeconds(state.stats, state.engaged, Date.now())
  setText('stat-sessions', String(state.stats.sessions))
  setText('stat-total', formatDuration(state.stats.totalActiveSeconds + liveElapsed))
  setText('stat-average', formatDuration(averageSessionSeconds(state.stats)))
  const resetButton = el('reset-stats')
  if (resetButton) resetButton.hidden = state.stats.sessions === 0 && state.stats.totalActiveSeconds === 0
  renderSessionElapsed(state)
  syncSessionTimer(state.engaged)

  if (trayReady) void syncTray(state)
}

let trayReady = false
let lastTrayIcon: string | null = null
let lastTrayTooltip: string | null = null
let lastTrayMenuJson: string | null = null
let sessionTicker: ReturnType<typeof setInterval> | undefined
let resetArmTimer: ReturnType<typeof setTimeout> | undefined

function disarmResetButton(): void {
  if (resetArmTimer) {
    clearTimeout(resetArmTimer)
    resetArmTimer = undefined
  }
  const button = el('reset-stats')
  if (button) {
    button.dataset.armed = 'false'
    button.textContent = 'Reset'
  }
}

function syncSessionTimer(engaged: boolean): void {
  if (engaged && !sessionTicker) {
    sessionTicker = setInterval(() => {
      if (document.hidden) return
      const current = controller.snapshot()
      renderSessionElapsed(current)
      const liveElapsed = activeSessionSeconds(current.stats, current.engaged, Date.now())
      setText('stat-total', formatDuration(current.stats.totalActiveSeconds + liveElapsed))
    }, 1000)
  }
  else if (!engaged && sessionTicker) {
    clearInterval(sessionTicker)
    sessionTicker = undefined
  }
}

async function syncTray(state: HushState): Promise<void> {
  const presentation = resolveTrayPresentation(state)
  const icon = HUSH_TRAY_ICONS[presentation.icon]
  const menuJson = JSON.stringify(presentation.menu)

  const tasks: Promise<void>[] = []
  if (icon !== lastTrayIcon) {
    lastTrayIcon = icon
    tasks.push(nativeTray.setIcon(icon))
  }
  if (presentation.tooltip !== lastTrayTooltip) {
    lastTrayTooltip = presentation.tooltip
    tasks.push(nativeTray.setTooltip(presentation.tooltip))
  }
  if (menuJson !== lastTrayMenuJson) {
    lastTrayMenuJson = menuJson
    tasks.push(nativeTray.setMenu(presentation.menu))
  }
  await Promise.all(tasks)
}

function clearError(): void {
  setText('error', '')
  const banner = el('error-banner')
  if (banner) banner.hidden = true
}

function reportError(error: unknown): void {
  const errorText = error instanceof Error ? error.message : typeof error === 'string' ? error : error && typeof error === 'object' && 'message' in error && typeof error.message === 'string' ? error.message : 'An unexpected error occurred. Please try again.'
  setText('error', errorText)
  const banner = el('error-banner')
  if (banner) banner.hidden = false
}

async function copyShortcutName(key: 'on' | 'off'): Promise<void> {
  const prefs = controller.snapshot().prefs
  const name = key === 'on' ? prefs.focusOnShortcut : prefs.focusOffShortcut
  await clipboard.writeText(name)
  const button = el(`copy-shortcut-${key}`)
  if (!button) return
  button.textContent = 'Copied'
  setTimeout(() => {
    if (button.textContent === 'Copied') button.textContent = 'Copy'
  }, 1600)
}

function quitGracefully(): void {
  contentObserver?.disconnect()
  syncSessionTimer(false)
  disarmResetButton()
  void controller.stop().then(() => app.quit()).catch(reportError)
}

function bindCheckbox(id: string, apply: (checked: boolean) => Promise<void>): void {
  const node = el<HTMLInputElement>(id)
  if (!node) return
  node.addEventListener('change', () => {
    // The controller re-renders from its own state, so a rejected or clamped
    // change corrects the checkbox rather than leaving the UI lying.
    void apply(node.checked).then(clearError, reportError)
  })
}

function bindNumberSelect(id: string, apply: (value: number) => Promise<void>): void {
  const node = el<HTMLSelectElement>(id)
  if (!node) return
  node.addEventListener('change', () => {
    const parsed = Number(node.value)
    if (Number.isFinite(parsed)) void apply(parsed).then(clearError, reportError)
  })
}

function bindTextInput(id: string, apply: (value: string) => Promise<void>): void {
  const node = el<HTMLInputElement>(id)
  if (!node) return
  node.addEventListener('change', () => {
    void apply(node.value).then(clearError, reportError)
  })
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!target || typeof target !== 'object' || !('tagName' in target)) return false
  const tag = String((target as { tagName: unknown }).tagName).toUpperCase()
  return tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA'
}

async function boot(): Promise<void> {
  controller.subscribe(render)

  bindCheckbox('toggle-focus', checked => controller.toggleFocus(checked))
  bindCheckbox('pref-automatic', checked => controller.updatePreferences({ automaticallyEnable: checked }))
  bindCheckbox('pref-keep', checked => controller.updatePreferences({ keepEnabledAfterSharing: checked }))
  bindCheckbox('pref-notify', checked => controller.updatePreferences({ showNotifications: checked }))
  bindCheckbox('pref-login', checked => controller.updatePreferences({ launchAtLogin: checked }))

  bindNumberSelect('pref-activation-delay', value => controller.updatePreferences({ activationDelayMs: value }))
  bindNumberSelect('pref-deactivation-delay', value => controller.updatePreferences({ deactivationDelayMs: value }))
  bindNumberSelect('pref-detection-interval', value => controller.updatePreferences({ detectionIntervalMs: value }))
  bindTextInput('pref-shortcut-on', value => controller.updatePreferences({ focusOnShortcut: value }))
  bindTextInput('pref-shortcut-off', value => controller.updatePreferences({ focusOffShortcut: value }))

  el('reset-stats')?.addEventListener('click', () => {
    const button = el('reset-stats')
    if (!button) return
    if (button.dataset.armed !== 'true') {
      button.dataset.armed = 'true'
      button.textContent = 'Confirm reset?'
      resetArmTimer = setTimeout(disarmResetButton, 4000)
      return
    }
    disarmResetButton()
    void controller.resetStatistics().then(clearError, reportError)
  })

  el('dismiss-error')?.addEventListener('click', clearError)

  el('recheck-shortcuts')?.addEventListener('click', () => {
    void controller.refreshShortcuts().then(() => {
      clearError()
      render(controller.snapshot())
    }, reportError)
  })

  el('open-shortcuts')?.addEventListener('click', () => {
    void shell.openExternal('shortcuts://').then(clearError, reportError)
  })

  el('copy-shortcut-on')?.addEventListener('click', () => {
    void copyShortcutName('on').catch(reportError)
  })
  el('copy-shortcut-off')?.addEventListener('click', () => {
    void copyShortcutName('off').catch(reportError)
  })

  el('grant-focus')?.addEventListener('click', () => {
    void controller.requestFocusAuthorization().then(clearError, reportError)
  })

  el('grant-recording')?.addEventListener('click', () => {
    void controller.requestScreenRecording().then(clearError, reportError)
  })
  el('grant-accessibility')?.addEventListener('click', () => {
    void controller.requestAccessibility().then(clearError, reportError)
  })

  el('quit')?.addEventListener('click', quitGracefully)

  nativeTray.onMenuAction(({ action }) => {
    const current = controller.snapshot()
    if (action === 'toggle-focus') {
      if (current.systemFocus === true && !current.engaged) return
      void controller.toggleFocus(!current.engaged).then(clearError, reportError)
    }
    else if (action === 'toggle-automatic') {
      void controller.updatePreferences({ automaticallyEnable: !current.prefs.automaticallyEnable }).then(clearError, reportError)
    }
    else if (action === 'toggle-keep') {
      void controller.updatePreferences({ keepEnabledAfterSharing: !current.prefs.keepEnabledAfterSharing }).then(clearError, reportError)
    }
    else if (action === 'hush-quit') {
      quitGracefully()
    }
  })

  window.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      void nativeWindow.hide()
      return
    }
    if (isEditableTarget(event.target)) return
    if (event.metaKey && event.shiftKey && event.key.toLowerCase() === 'f') {
      event.preventDefault()
      const current = controller.snapshot()
      if (current.systemFocus === true && !current.engaged) return
      void controller.toggleFocus(!current.engaged).then(clearError, reportError)
    }
    else if (event.metaKey && !event.shiftKey && event.key === ',') {
      event.preventDefault()
      const settings = el<HTMLDetailsElement>('advanced-settings')
      if (settings) settings.toggleAttribute('open')
    }
    else if (event.metaKey && !event.shiftKey && event.key.toLowerCase() === 'q') {
      event.preventDefault()
      quitGracefully()
    }
  })
  window.addEventListener('craft:window:focus', () => {
    el('app')?.focus({ preventScroll: true })
    void controller.refreshNativeState().catch(reportError)
  })
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) void controller.refreshNativeState().catch(reportError)
  })

  await controller.start()
  trayReady = true
  await syncTray(controller.snapshot())
  await nativeTray.setTitle('')
  const root = el('app')
  if (root) {
    root.dataset.ready = 'true'
    if (typeof ResizeObserver !== 'undefined' && nativeWindow.available) {
      contentObserver = new ResizeObserver(() => {
        const height = Math.min(Math.ceil(root.scrollHeight), window.screen.availHeight - 48)
        if (height > 0) void nativeWindow.setSize(368, height)
      })
      contentObserver.observe(root)
    }
  }
}

let contentObserver: ResizeObserver | undefined
void boot().catch(reportError)
