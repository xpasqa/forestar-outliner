import { useEffect, useState } from "react";
import { installApp, isIos, usePwa } from "../pwa";

/**
 * Opened by the homepage's "Add to Home Screen" (/app/?install):
 * Android and desktop Chrome get the real install button, iPhone gets the
 * two Safari steps (iOS lets only the user add a web app to the home screen).
 */
export function InstallSheet() {
  const [open, setOpen] = useState(() => new URLSearchParams(location.search).has("install"));
  const canInstall = usePwa((s) => s.canInstall);
  const installed = usePwa((s) => s.installed);

  useEffect(() => {
    if (!open) return;
    // Tidy the address so a reload does not reopen the sheet.
    const url = new URL(location.href);
    url.searchParams.delete("install");
    history.replaceState(history.state, "", url.pathname + url.search + url.hash);
  }, [open]);

  if (!open || installed) return null;
  const close = () => setOpen(false);

  return (
    <div className="install-backdrop" onClick={(e) => e.target === e.currentTarget && close()}>
      <div className="install-sheet" role="dialog" aria-modal="true" aria-label="Add Forestar to your Home Screen">
        <img src="/logo.svg" alt="" width={56} height={56} />
        <h2>Add Forestar to your Home Screen</h2>
        <p className="install-lead">It opens full screen like an app, works offline and stays in sync.</p>

        {isIos ? (
          <ol className="install-steps">
            <li>
              Tap <b>Share</b> <span className="share-glyph" aria-hidden>⎋</span> in Safari’s toolbar
            </li>
            <li>
              Choose <b>Add to Home Screen</b>, then <b>Add</b>
            </li>
          </ol>
        ) : canInstall ? (
          <button
            className="btn primary install-go"
            onClick={async () => {
              await installApp();
              close();
            }}
          >
            Install Forestar
          </button>
        ) : (
          <ol className="install-steps">
            <li>
              Open your browser’s <b>menu</b> (⋮)
            </li>
            <li>
              Choose <b>Install app</b> or <b>Add to Home screen</b>
            </li>
          </ol>
        )}

        <button className="link install-later" onClick={close}>
          Not now
        </button>
      </div>
    </div>
  );
}
