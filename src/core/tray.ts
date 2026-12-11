import type { Preferences, ShareState } from './types'

/** Visual state of Hush's menu-bar template icon. */
export type TrayVisualState = 'idle' | 'sharing' | 'active'

/** Minimal snapshot required to derive the native status-item presentation. */
export interface TraySnapshot {
  sharingReadable: boolean
  share: ShareState
  engaged: boolean
  systemFocus: boolean | null
  status: string
  prefs: Pick<Preferences, 'automaticallyEnable' | 'keepEnabledAfterSharing'>
}

export interface TrayMenuEntry {
  id?: string
  label?: string
  type: 'normal' | 'separator' | 'checkbox'
  checked?: boolean
  enabled?: boolean
  action?: string
}

export interface TrayPresentation {
  icon: TrayVisualState
  tooltip: string
  menu: TrayMenuEntry[]
}

export const IDLE_TRAY_TOOLTIP = 'Hush — a little peace of mind'

/**
 * Derive the menu-bar icon state, tooltip, and right-click menu from live app state.
 *
 * Pure and platform-free so every tray state transition can be asserted in unit tests.
 */
export function resolveTrayPresentation(state: TraySnapshot): TrayPresentation {
  const sharing = state.sharingReadable && state.share.sharing
  const icon: TrayVisualState = state.engaged ? 'active' : sharing ? 'sharing' : 'idle'

  const tooltip = state.engaged
    ? `Hush — Focus on · ${state.status}`
    : sharing
      ? `Hush — ${state.status}`
      : IDLE_TRAY_TOOLTIP

  const externalFocusActive = state.systemFocus === true && !state.engaged
  const focusLabel = state.engaged
    ? 'Turn Focus Off'
    : externalFocusActive
      ? 'Your Focus Is Active'
      : 'Turn Focus On'

  const menu: TrayMenuEntry[] = [
    { id: 'status', label: state.status, type: 'normal', enabled: false },
    { type: 'separator' },
    { id: 'toggle-focus', label: focusLabel, type: 'normal', enabled: !externalFocusActive, action: 'toggle-focus' },
    { id: 'toggle-automatic', label: 'Automatic Focus', type: 'checkbox', checked: state.prefs.automaticallyEnable, enabled: true, action: 'toggle-automatic' },
    { id: 'toggle-keep', label: 'Stay in Focus After Sharing', type: 'checkbox', checked: state.prefs.keepEnabledAfterSharing, enabled: true, action: 'toggle-keep' },
    { type: 'separator' },
    { id: 'open', label: 'Open Hush', type: 'normal', enabled: true, action: 'show' },
    { id: 'quit', label: 'Quit Hush', type: 'normal', enabled: true, action: 'hush-quit' },
  ]

  return { icon, tooltip, menu }
}
