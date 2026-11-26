export default defineBackground(() => {
  const register = () =>
    registerRedirects().catch((err) => console.error('[Flora] Could not register redirects:', err));

  // Register every time the service worker starts (install, update, reload,
  // browser start), so the rules always match the current code and settings.
  register();

  // Toolbar icon opens Flora, which also works when redirects are turned off.
  browser.action.onClicked.addListener(() => {
    browser.tabs.create({ url: browser.runtime.getURL('/app.html#/home') });
  });
});
