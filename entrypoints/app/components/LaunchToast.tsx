import { useEffect, useState } from 'react';

/**
 * Play and Join links open the Roblox app directly (roblox://). Chrome gives no
 * feedback while the app starts, so show a short notice whenever one is clicked.
 */
const LAUNCH_EVENT = 'flora:launch';

/** Opens a roblox:// link from code (not a plain link click) and shows the notice. */
export function launch(url: string) {
  window.dispatchEvent(new Event(LAUNCH_EVENT));
  window.location.href = url;
}

export function LaunchToast() {
  const [shown, setShown] = useState(false);

  useEffect(() => {
    let timer: number | undefined;
    const show = () => {
      setShown(true);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setShown(false), 6000);
    };
    const onClick = (e: MouseEvent) => {
      if ((e.target as HTMLElement).closest?.('a[href^="roblox://"]')) show();
    };
    document.addEventListener('click', onClick);
    window.addEventListener(LAUNCH_EVENT, show);
    return () => {
      document.removeEventListener('click', onClick);
      window.removeEventListener(LAUNCH_EVENT, show);
      window.clearTimeout(timer);
    };
  }, []);

  if (!shown) return null;
  return (
    <div className="toast" role="status">
      <span>
        <strong>Opening Roblox…</strong>
        <span className="muted"> If Chrome asks, choose Open Roblox.</span>
      </span>
      <button className="toast-close" onClick={() => setShown(false)} aria-label="Dismiss">
        ✕
      </button>
    </div>
  );
}
