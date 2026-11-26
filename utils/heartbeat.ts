/**
 * Shows you as online on Roblox while you use Flora. Roblox's own site does
 * this by sending a "pulse" every 30 seconds while you're active on the page
 * (clicking, typing, scrolling), and stops when you leave or go idle. Flora
 * sends the same pulse, the same way.
 */
import { api, post } from './roblox';

const INTERVAL_MS = 30_000;
/** Same events Roblox's site counts as "still here". */
const ACTIVE = [
  'click',
  'dblclick',
  'focus',
  'keypress',
  'mousedown',
  'mouseover',
  'scroll',
  'touchmove',
  'touchstart',
];

/** Starts pulsing. Returns a function that stops it. */
export function startHeartbeat(): () => void {
  const sessionId = crypto.randomUUID();
  let running = false;
  /** Whether there was activity since the last pulse. */
  let active = true;
  let timer = 0;
  let stopped = false;

  const pulse = () => {
    if (stopped) return;
    running = true;
    active = false;
    post(api('apis', '/user-heartbeats-api/pulse'), {
      clientSideTimestampEpochMs: Date.now(),
      sessionInfo: { sessionId },
      locationInfo: { websiteLocationInfo: { url: 'https://www.roblox.com/home' } },
    }).catch((err) => console.debug('[Flora] Presence pulse failed', err));
    // Keep going only while you're doing something; otherwise wait for the next sign of life.
    timer = window.setTimeout(() => (active && !document.hidden ? pulse() : (running = false)), INTERVAL_MS);
  };
  const onActive = () => {
    if (running) active = true;
    else pulse();
  };
  const onBlur = () => {
    active = false;
  };

  for (const e of ACTIVE) window.addEventListener(e, onActive, { passive: true, capture: true });
  window.addEventListener('blur', onBlur);
  pulse();

  return () => {
    stopped = true;
    window.clearTimeout(timer);
    for (const e of ACTIVE) window.removeEventListener(e, onActive, { capture: true });
    window.removeEventListener('blur', onBlur);
  };
}
