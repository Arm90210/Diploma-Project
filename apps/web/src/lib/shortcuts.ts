// Player keyboard shortcuts (step 2b.4). Kept apart from the DOM so the rules can be tested.
export type PlayerAction = 'toggle' | 'back' | 'forward' | 'next' | 'previous' | 'mute';
export type KeyInfo = { key: string; shiftKey: boolean; ctrlKey: boolean; metaKey: boolean; altKey: boolean; repeat: boolean; target: { tagName?: string; isContentEditable?: boolean; type?: string } | null };

export const SEEK_STEP_S = 5;
export const SHORTCUTS: { keys: string; action: string }[] = [
  { keys: 'Space or K', action: 'Play or pause' },
  { keys: '← / →', action: `Back or forward ${SEEK_STEP_S} seconds` },
  { keys: 'Shift + P / Shift + N', action: 'Previous or next track' },
  { keys: 'M', action: 'Mute or unmute' },
];

// Typing, choosing and pressing controls keep their own keys: Space on a focused button presses
// that button, and arrows move a focused slider or select.
const OWN_KEYS = new Set(['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON', 'A', 'SUMMARY', 'AUDIO', 'VIDEO']);

export function shortcutFor(event: KeyInfo): PlayerAction | null {
  if (event.ctrlKey || event.metaKey || event.altKey) return null;
  const target = event.target;
  if (target && (target.isContentEditable || OWN_KEYS.has((target.tagName ?? '').toUpperCase()))) return null;
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
  if (event.shiftKey) return key === 'n' ? 'next' : key === 'p' ? 'previous' : null;
  if (key === ' ' || key === 'k') return event.repeat ? null : 'toggle';
  if (key === 'ArrowLeft') return 'back';
  if (key === 'ArrowRight') return 'forward';
  if (key === 'm') return event.repeat ? null : 'mute';
  return null;
}
