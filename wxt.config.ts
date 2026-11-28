import { defineConfig } from 'wxt';

/**
 * Public key that pins the Chrome extension ID to depickoblehkpifokkeeolpgflgjemdc,
 * so the extension's address (and the server's allowed origin) never changes.
 * It's a public key, so it's safe in git. The Chrome Web Store gives its own key
 * when Flora is published there; swap it in then and update the Roblox app's redirect.
 */
const CHROME_KEY =
  'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAtBfScwVl49/iRHh4CqVMuez9TWrDDsmK0CXx13vmG84vYktcb72BIH4pDg7bzRgLOISpJqGhCdkhFbeatyvUGla2e22i3qgqvWqFXjH04tcfY3MgYFpe8tTBNOliQSa/sT+/cBBNX0LmqBy9kQ97x231+ZIRpXR+0RC302SaEamb5uif6KZ+sR+/WtZjdkHlYnqhUiBSsyChXYpB2tkT/lINRzc8V9sVHQ+RHVDPmW8ElZXjNn8qJdV2ZzN0PSCj2FRw8g2hxeHyyiJHQoAqcnKILD7BOmR6abl/vNlhxrLB4DEW75j1WnxxA1SKw0jOJudkui5H1a0B1amuuyOVsQIDAQAB';

export default defineConfig({
  modules: ['@wxt-dev/module-react'],
  manifest: ({ browser }) => ({
    ...(browser === 'chrome' ? { key: CHROME_KEY } : {}),
    name: 'Flora',
    description: 'Turning Roblox into the social platform it wishes it was.',
    permissions: ['declarativeNetRequest', 'storage'],
    // rbxcdn.com serves the 3D model files the item cache stores.
    // flora-api is Flora's own server (statuses and other social features).
    // localhost lets Flora read the "Sign in with Roblox" redirect (utils/flora.ts) from its sign-in window.
    host_permissions: [
      '*://*.roblox.com/*',
      '*://*.rbxcdn.com/*',
      'https://flora-api.grovuss.workers.dev/*',
      'http://localhost/*',
    ],
    // Clicking the toolbar icon opens Flora (handled in background.ts).
    action: { default_title: 'Open Flora' },
    // Redirect rules can only point at extension pages that are web accessible.
    web_accessible_resources: [
      {
        resources: ['app.html'],
        matches: ['*://*.roblox.com/*'],
      },
    ],
  }),
});
