/** Plain pages Roblox asks for before an OAuth app can be published. Review the wording before publishing. */

export function page(title: string, body: string) {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title>
<style>
  body { margin: 0; padding: 40px 16px; background: #131513; color: #e6ebe4; font: 16px/1.6 system-ui, sans-serif; }
  main { max-width: 680px; margin: 0 auto; }
  h1 { font-size: 28px; margin: 0 0 8px; } h2 { font-size: 18px; margin: 28px 0 6px; }
  a { color: #75b825; } .muted { color: #9aa396; }
</style></head><body><main><h1>${title}</h1>${body}</main></body></html>`;
  return new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
}

export const PRIVACY = `
<p class="muted">Last updated 26 November 2026</p>
<p>Flora is a browser extension that gives the Roblox website a new look. Most of Flora runs only in your
browser. This page covers the optional Flora account, which powers custom statuses and other social features.</p>

<h2>What Flora stores</h2>
<ul>
  <li>Your Roblox user ID, username and display name, which Roblox shares when you choose "Sign in with Roblox".</li>
  <li>Your Flora status (text, emoji and when it expires) and who may see it.</li>
  <li>The IDs of your Roblox friends, so only real friends see a friends-only status.</li>
  <li>When you last used Flora, and sign-in sessions (stored as one-way hashes).</li>
</ul>

<h2>What Flora never gets</h2>
<p>Your Roblox password, cookies or session. Flora asks Roblox only for your identity (the <code>openid</code>
and <code>profile</code> scopes) and throws Roblox's access token away right after reading it.</p>

<h2>Who sees it</h2>
<p>Your status is shown to the people your visibility setting allows: everyone, friends only, or nobody.
Flora doesn't sell or share data with anyone else. It's hosted on Cloudflare.</p>

<h2>Deleting your data</h2>
<p>In Flora, open Settings and choose "Delete my Flora data". Everything above is removed at once.
You can also revoke Flora's access from your Roblox account settings.</p>
`;

export const TERMS = `
<p class="muted">Last updated 26 November 2026</p>
<p>Flora is a free, unofficial extension and isn't affiliated with Roblox Corporation.</p>
<h2>Using Flora's social features</h2>
<ul>
  <li>You need a Roblox account and must follow Roblox's own Terms of Use.</li>
  <li>Don't use statuses to harass anyone, share personal information, or post links or anything Roblox wouldn't allow.</li>
  <li>Statuses that break these rules may be removed, and accounts that keep breaking them may lose access.</li>
</ul>
<h2>No warranty</h2>
<p>Flora is provided as is. Features can change or stop working, especially when Roblox changes its website.</p>
`;
