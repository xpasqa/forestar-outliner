import { useEffect } from "react";
import { create } from "zustand";
import { setPref, usePrefs, type Accent, type Font, type PageWidth, type TextSize, type Theme } from "../lib/prefs";
import { Icon } from "./Icon";
import { installApp, isIos, usePwa } from "../pwa";
import { AiKeySettings } from "./AiKeySettings";
import { AccountSettings } from "./AccountSettings";
import { useSync } from "../sync/engine";

export const useSettings = create<{ open: boolean }>(() => ({ open: false }));
export const openSettings = () => useSettings.setState({ open: true });
const close = () => useSettings.setState({ open: false });

const THEMES: { value: Theme; label: string; swatch: [string, string] }[] = [
  { value: "system", label: "System", swatch: ["#fbfaf7", "#1a1918"] },
  { value: "light", label: "Light", swatch: ["#fbfaf7", "#fbfaf7"] },
  { value: "dark", label: "Dark", swatch: ["#1a1918", "#1a1918"] },
  { value: "cream", label: "Cream", swatch: ["#f7f1e3", "#f7f1e3"] },
];

const SIZES: { value: TextSize; label: string; px: number }[] = [
  { value: "small", label: "Small", px: 13 },
  { value: "medium", label: "Default", px: 15 },
  { value: "large", label: "Large", px: 17 },
  { value: "xlarge", label: "Larger", px: 19 },
];

const WIDTHS: { value: PageWidth; label: string }[] = [
  { value: "centered", label: "Centered" },
  { value: "full", label: "Full width" },
];

const FONTS: { value: Font; label: string; sample: string }[] = [
  { value: "jakarta", label: "Plus Jakarta Sans", sample: '"Plus Jakarta Sans Variable", sans-serif' },
  { value: "system", label: "System", sample: "-apple-system, BlinkMacSystemFont, system-ui, sans-serif" },
];

const ACCENTS: { value: Accent; label: string; color: string }[] = [
  { value: "theme", label: "Theme default", color: "conic-gradient(#5b4bf0 0 50%, #b4532a 0)" },
  { value: "violet", label: "Violet", color: "#5b4bf0" },
  { value: "blue", label: "Blue", color: "#2f6fde" },
  { value: "green", label: "Green", color: "#1f8a5b" },
  { value: "orange", label: "Orange", color: "#d06a12" },
  { value: "pink", label: "Pink", color: "#cf3d86" },
];

/** Appearance settings: theme, font, text size, accent. Saved on this device. */
export function Settings() {
  const open = useSettings((s) => s.open);
  const prefs = usePrefs();
  const pwa = usePwa();
  const signedIn = useSync((s) => !!s.user);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  if (!open) return null;

  return (
    <div className="login" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="login-card settings" role="dialog" aria-modal="true" aria-label="Settings">
        <button className="login-close" aria-label="Close" onClick={close}>
          ×
        </button>
        <h1>Settings</h1>

        <section className="set-group">
          <h2>Theme</h2>
          <div className="set-options">
            {THEMES.map((t) => (
              <button
                key={t.value}
                className={`set-theme${prefs.theme === t.value ? " is-on" : ""}`}
                aria-pressed={prefs.theme === t.value}
                onClick={() => setPref("theme", t.value)}
              >
                <span className="set-swatch" style={{ background: `linear-gradient(135deg, ${t.swatch[0]} 50%, ${t.swatch[1]} 50%)` }} />
                {t.label}
              </button>
            ))}
          </div>
        </section>

        <section className="set-group">
          <h2>Font</h2>
          <div className="set-options">
            {FONTS.map((f) => (
              <button
                key={f.value}
                className={`set-font${prefs.font === f.value ? " is-on" : ""}`}
                aria-pressed={prefs.font === f.value}
                onClick={() => setPref("font", f.value)}
              >
                <span style={{ fontFamily: f.sample }}>Aa</span>
                {f.label}
              </button>
            ))}
          </div>
        </section>

        <section className="set-group">
          <h2>Text size</h2>
          <div className="set-options set-sizes">
            {SIZES.map((z) => (
              <button
                key={z.value}
                className={`set-font${prefs.size === z.value ? " is-on" : ""}`}
                aria-pressed={prefs.size === z.value}
                onClick={() => setPref("size", z.value)}
              >
                <span style={{ fontSize: z.px + 4 }}>Aa</span>
                {z.label}
              </button>
            ))}
          </div>
        </section>

        <section className="set-group">
          <h2>Page width</h2>
          <div className="set-options set-widths">
            {WIDTHS.map((w) => (
              <button
                key={w.value}
                className={`set-font${prefs.width === w.value ? " is-on" : ""}`}
                aria-pressed={prefs.width === w.value}
                onClick={() => setPref("width", w.value)}
              >
                <span className={`width-glyph ${w.value}`} aria-hidden>
                  <i />
                  <i />
                  <i />
                </span>
                {w.label}
              </button>
            ))}
          </div>
        </section>

        <section className="set-group">
          <h2>Accent color</h2>
          <div className="set-accents">
            {ACCENTS.map((a) => (
              <button
                key={a.value}
                className={`set-accent${prefs.accent === a.value ? " is-on" : ""}`}
                title={a.label}
                aria-label={a.label}
                aria-pressed={prefs.accent === a.value}
                onClick={() => setPref("accent", a.value)}
                style={{ background: a.color }}
              >
                {prefs.accent === a.value && <Icon name="check" size={14} />}
              </button>
            ))}
          </div>
        </section>

        {signedIn && (
          <section className="set-group">
            <h2>Account</h2>
            <AccountSettings />
          </section>
        )}

        <section className="set-group">
          <h2>AI</h2>
          <AiKeySettings onSignIn={close} />
        </section>

        {!pwa.installed && (pwa.canInstall || isIos) && (
          <section className="set-group">
            <h2>App</h2>
            {pwa.canInstall ? (
              <button className="btn primary" onClick={() => void installApp()}>
                Install Forestar
              </button>
            ) : (
              <p className="set-note">On iPhone: tap Share, then “Add to Home Screen”.</p>
            )}
          </section>
        )}

        <p className="set-note">Saved on this device.</p>
      </div>
    </div>
  );
}
