/**
 * Anti-slop: hides games whose thumbnails an AI-image detector flags.
 *
 * The API key is the user's own, pasted in Settings and kept only in this
 * browser's extension storage. It is never bundled into Flora's code.
 *
 * Checks cost money (the free plan allows 500 a month), so:
 * - only thumbnails actually on screen are checked,
 * - every verdict is cached forever, keyed by the thumbnail URL,
 * - a monthly limit stops checks; unchecked games then show normally.
 */

const ENDPOINT = 'https://api.aiimagedetectorapi.com/v1/detect';
const KEY = 'antiSlop';
const VERDICTS_KEY = 'antiSlop.verdicts';
const CONCURRENCY = 2;

export interface AntiSlopSettings {
  enabled: boolean;
  apiKey: string;
  /** Checks allowed per calendar month. */
  monthlyLimit: number;
  /** "2026-11" */
  usageMonth: string;
  usedThisMonth: number;
}

export interface Verdict {
  ai: boolean;
  confidence: number | null;
}

const DEFAULTS: AntiSlopSettings = {
  enabled: false,
  apiKey: '',
  monthlyLimit: 500,
  usageMonth: '',
  usedThisMonth: 0,
};

const thisMonth = () => new Date().toISOString().slice(0, 7);

export async function getAntiSlop(): Promise<AntiSlopSettings> {
  const stored = (await browser.storage.local.get(KEY))[KEY] as Partial<AntiSlopSettings> | undefined;
  const s = { ...DEFAULTS, ...stored };
  // A new month resets the counter.
  if (s.usageMonth !== thisMonth()) return { ...s, usageMonth: thisMonth(), usedThisMonth: 0 };
  return s;
}

export async function setAntiSlop(patch: Partial<AntiSlopSettings>): Promise<AntiSlopSettings> {
  const next = { ...(await getAntiSlop()), ...patch };
  await browser.storage.local.set({ [KEY]: next });
  notify();
  return next;
}

/* ---------- Change notifications (for the page's hooks) ---------- */

const listeners = new Set<() => void>();
export function onAntiSlopChange(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
const notify = () => listeners.forEach((fn) => fn());

/* ---------- Verdict cache ---------- */

let cache: Record<string, Verdict> | null = null;
async function verdicts(): Promise<Record<string, Verdict>> {
  if (!cache)
    cache = ((await browser.storage.local.get(VERDICTS_KEY))[VERDICTS_KEY] as Record<string, Verdict>) ?? {};
  return cache;
}
let saveTimer: number | undefined;
function saveVerdicts() {
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => {
    if (cache) browser.storage.local.set({ [VERDICTS_KEY]: cache });
  }, 500);
}

export async function cachedVerdict(imageUrl: string): Promise<Verdict | undefined> {
  return (await verdicts())[imageUrl];
}

export async function clearVerdicts(): Promise<void> {
  cache = {};
  await browser.storage.local.remove(VERDICTS_KEY);
  notify();
}

/* ---------- Checking ---------- */

export class AntiSlopStop extends Error {}

/** Reads the verdict from the response, tolerating a few likely shapes. */
function readVerdict(body: Record<string, unknown>): Verdict {
  const data = (body.data ?? body.result ?? body) as Record<string, unknown>;
  const conf =
    typeof data.confidence === 'number'
      ? data.confidence
      : typeof data.ai_probability === 'number'
        ? data.ai_probability
        : null;
  const flag = data.is_ai_generated ?? data.is_ai ?? data.ai_generated;
  return { ai: typeof flag === 'boolean' ? flag : (conf ?? 0) >= 0.5, confidence: conf };
}

let stopped: string | null = null;
/** Why checking stopped this session (bad key, out of credits…), if it did. */
export const stopReason = () => stopped;

async function detect(imageUrl: string, apiKey: string): Promise<Verdict> {
  const image = await fetch(imageUrl);
  if (!image.ok) throw new Error(`Thumbnail ${image.status}`);
  const form = new FormData();
  form.append('image', await image.blob(), 'thumbnail.png');
  const res = await fetch(ENDPOINT, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}` },
    body: form,
  });
  if (res.status === 401 || res.status === 403) throw new AntiSlopStop('The API key was refused.');
  if (res.status === 402 || res.status === 429)
    throw new AntiSlopStop('The detector is out of checks for now.');
  if (!res.ok) throw new Error(`Detector ${res.status}`);
  return readVerdict(await res.json());
}

const inFlight = new Map<string, Promise<Verdict | null>>();
const queue: (() => void)[] = [];
let running = 0;

function schedule<T>(task: () => Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const start = () => {
      running++;
      task()
        .then(resolve, reject)
        .finally(() => {
          running--;
          queue.shift()?.();
        });
    };
    if (running < CONCURRENCY) start();
    else queue.push(start);
  });
}

/**
 * The verdict for one thumbnail: from the cache, or checked now if anti-slop
 * is on and this month's limit allows it. null means "not checked".
 */
export function checkThumbnail(imageUrl: string): Promise<Verdict | null> {
  const pending = inFlight.get(imageUrl);
  if (pending) return pending;

  const job = (async () => {
    const known = await cachedVerdict(imageUrl);
    if (known) return known;
    if (stopped) return null;
    return schedule(async () => {
      const settings = await getAntiSlop();
      if (!settings.enabled || !settings.apiKey || settings.usedThisMonth >= settings.monthlyLimit)
        return null;
      // Count the check before sending, so a burst can't overshoot the limit.
      await setAntiSlop({ usedThisMonth: settings.usedThisMonth + 1, usageMonth: settings.usageMonth });
      try {
        const verdict = await detect(imageUrl, settings.apiKey);
        (await verdicts())[imageUrl] = verdict;
        saveVerdicts();
        return verdict;
      } catch (err) {
        if (err instanceof AntiSlopStop) {
          stopped = err.message;
          notify();
        } else {
          console.warn('[Flora] Anti-slop check failed', err);
        }
        return null;
      }
    });
  })().finally(() => inFlight.delete(imageUrl));

  inFlight.set(imageUrl, job);
  return job;
}

/** After the user fixes their key, try again. */
export function resetStop() {
  stopped = null;
  notify();
}
