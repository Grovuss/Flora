import { defineWebExtConfig } from 'wxt';

// Regular Chrome (137+) ignores --load-extension, so WXT's auto-opened browser
// starts without Flora. Load .output/chrome-mv3-dev yourself via
// chrome://extensions → "Load unpacked"; the dev server still hot-reloads it.
export default defineWebExtConfig({
  disabled: true,
});
