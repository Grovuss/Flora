/**
 * Redirect rules that send roblox.com pages to Flora.
 *
 * Rules are registered as dynamic declarativeNetRequest rules at runtime,
 * because the redirect target needs this extension's ID, which a static
 * rules file can't know ahead of time.
 *
 * Only the redirect itself uses a regex. Chrome rejects the whole batch if any
 * one regex is too complex, so the pass-through pages are plain URL filters.
 */

type Rule = Browser.declarativeNetRequest.Rule;
type ResourceType = Browser.declarativeNetRequest.ResourceType;

/** Query flag that skips the redirect once ("Open on Roblox.com"). */
export const BYPASS_PARAM = 'flora';
export const BYPASS_VALUE = 'off';

/** Path prefixes that must always load on the real Roblox site. */
const PASSTHROUGH_PATHS = [
  // Signing in and account security
  'login',
  'newlogin',
  'signup',
  'logout',
  'account',
  'my/account',
  'reset-password',
  'request-reset-password',
  'forgot',
  'verification',
  'id-verification',
  'oauth',
  'authorize',
  'parents',
  // Money
  'upgrades',
  'premium',
  'transactions',
  'giftcard',
  'gift-cards',
  'redeem',
  'promocodes',
  'gamecards',
  // Launching the Roblox client
  'games/start',
  // Help, safety, legal, creator tools
  'support',
  'abusereport',
  'info',
  'build',
  'develop',
  'create',
];

const MAIN_FRAME = ['main_frame' as ResourceType];

const REDIRECT_RULE_ID = 1;
const BYPASS_RULE_ID = 2;
const PASSTHROUGH_RULE_START = 100;

function buildRules(): Rule[] {
  const app = browser.runtime.getURL('/app.html');

  const redirect: Rule = {
    id: REDIRECT_RULE_ID,
    priority: 1,
    action: {
      type: 'redirect' as Rule['action']['type'],
      // \1 is the path + query on roblox.com; it rides along in our hash.
      redirect: { regexSubstitution: `${app}#\\1` },
    },
    condition: {
      regexFilter: String.raw`^https?://(?:www\.)?roblox\.com(/.*)?$`,
      resourceTypes: MAIN_FRAME,
    },
  };

  const allow = (id: number, urlFilter: string): Rule => ({
    id,
    priority: 2,
    action: { type: 'allow' as Rule['action']['type'] },
    condition: { urlFilter, resourceTypes: MAIN_FRAME },
  });

  return [
    redirect,
    allow(BYPASS_RULE_ID, `||roblox.com/*${BYPASS_PARAM}=${BYPASS_VALUE}`),
    ...PASSTHROUGH_PATHS.map((path, i) => allow(PASSTHROUGH_RULE_START + i, `||roblox.com/${path}`)),
  ];
}

const ENABLED_KEY = 'redirectsEnabled';

/** Whether roblox.com should open in Flora (on unless turned off in Settings). */
export async function getRedirectsEnabled(): Promise<boolean> {
  const stored = await browser.storage.local.get(ENABLED_KEY);
  return stored[ENABLED_KEY] !== false;
}

export async function setRedirectsEnabled(enabled: boolean): Promise<void> {
  await browser.storage.local.set({ [ENABLED_KEY]: enabled });
  await registerRedirects();
}

/** Replace all of Flora's redirect rules with the current set (none when turned off). */
export async function registerRedirects(): Promise<void> {
  const rules = (await getRedirectsEnabled()) ? buildRules() : [];
  const existing = await browser.declarativeNetRequest.getDynamicRules();
  await browser.declarativeNetRequest.updateDynamicRules({
    removeRuleIds: existing.map((rule) => rule.id),
    addRules: rules,
  });
  const active = await browser.declarativeNetRequest.getDynamicRules();
  console.info(`[Flora] ${active.length} redirect rules active`);
}
