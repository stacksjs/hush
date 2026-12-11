import type { Preferences, ShareState } from './types'

export interface HeroSnapshot {
  sharingReadable: boolean
  share: ShareState
  engaged: boolean
  transitionPending: boolean
  systemFocus: boolean | null
  prefs: Pick<Preferences, 'automaticallyEnable'>
}

export interface HeroCopy {
  eyebrow: string
  title: string
  description: string
}

/**
 * Derive truthful, calm hero copy for every Hush state — including activation
 * delays, post-share cooldowns, manual mode, and pre-existing user Focus.
 */
export function resolveHeroCopy(state: HeroSnapshot): HeroCopy {
  if (!state.sharingReadable) {
    return {
      eyebrow: 'Room for a little quiet',
      title: 'Getting ready…',
      description: 'Checking your Mac’s sharing controls.',
    }
  }

  if (state.engaged) {
    if (state.transitionPending) {
      return {
        eyebrow: 'Cooling down',
        title: 'Returning to normal…',
        description: 'Waiting a moment before restoring notifications.',
      }
    }
    return {
      eyebrow: 'Quiet mode active',
      title: 'Enjoy a little quiet.',
      description: 'Notifications can wait. Be here, now.',
    }
  }

  if (state.share.sharing) {
    if (state.transitionPending) {
      return {
        eyebrow: 'Sharing detected',
        title: 'Quieting down…',
        description: 'Holding a moment before turning Focus on.',
      }
    }
    if (state.systemFocus === true) {
      return {
        eyebrow: 'Sharing detected',
        title: 'Your Focus comes first.',
        description: 'Your existing Focus stays just as you left it.',
      }
    }
    if (!state.prefs.automaticallyEnable) {
      return {
        eyebrow: 'Manual mode',
        title: 'Sharing in manual mode.',
        description: 'Automatic Focus is off. Toggle Focus below if you want quiet.',
      }
    }
    return {
      eyebrow: 'Setup needed',
      title: 'Finish setup to silence calls.',
      description: 'Complete the steps below so Hush can turn Focus on automatically.',
    }
  }

  if (state.systemFocus === true) {
    return {
      eyebrow: 'Focus active',
      title: 'Your Focus comes first.',
      description: 'Your existing Focus stays just as you left it.',
    }
  }

  if (!state.prefs.automaticallyEnable) {
    return {
      eyebrow: 'Automatic paused',
      title: 'Automatic Focus is paused.',
      description: 'Turn Focus on below whenever you want quiet.',
    }
  }

  return {
    eyebrow: 'Room for a little quiet',
    title: 'Ready when you share.',
    description: 'Your next call, without the interruptions.',
  }
}
