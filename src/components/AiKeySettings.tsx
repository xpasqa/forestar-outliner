import { useEffect, useState } from "react";
import { api, ApiError, NetworkError, type AiSettings } from "../sync/api";
import { openLogin, useSync } from "../sync/engine";
import { setAiConfigured } from "../lib/aiStatus";

type Status = { tone: "ok" | "error" | "info"; text: string } | null;

/** Bring your own key: the user's AI provider, saved encrypted on the server. */
export function AiKeySettings({ onSignIn }: { onSignIn: () => void }) {
  const signedIn = useSync((s) => !!s.user);
  const [saved, setSaved] = useState<AiSettings | null>(null);
  const [baseUrl, setBaseUrl] = useState("");
  const [model, setModel] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [busy, setBusy] = useState<"" | "test" | "save" | "remove">("");
  const [status, setStatus] = useState<Status>(null);

  useEffect(() => {
    if (!signedIn) return;
    api
      .aiSettings()
      .then((s) => {
        setSaved(s);
        setAiConfigured(s.configured);
        setBaseUrl(s.baseUrl);
        setModel(s.model);
      })
      .catch(() => setStatus({ tone: "error", text: "Couldn't load your AI settings." }));
  }, [signedIn]);

  if (!signedIn) {
    return (
      <p className="set-note">
        Use AI with your own key from any OpenAI-compatible provider.{" "}
        <button
          className="link"
          onClick={() => {
            onSignIn();
            openLogin();
          }}
        >
          Sign in to add it
        </button>
      </p>
    );
  }

  const input = { baseUrl, model, apiKey };
  const fail = (e: unknown) =>
    setStatus({
      tone: "error",
      text: e instanceof ApiError ? e.message : e instanceof NetworkError ? "Can't reach the server." : "Something went wrong.",
    });

  const test = async () => {
    setBusy("test");
    setStatus(null);
    try {
      const r = await api.testAiSettings(input);
      setStatus(r.ok ? { tone: "ok", text: "It works." } : { tone: "error", text: r.message ?? "The provider refused the request." });
    } catch (e) {
      fail(e);
    } finally {
      setBusy("");
    }
  };

  const save = async () => {
    setBusy("save");
    setStatus(null);
    try {
      const s = await api.saveAiSettings(input);
      setSaved(s);
      setAiConfigured(s.configured);
      setApiKey("");
      setStatus({ tone: "ok", text: "Saved. AI now uses your key." });
    } catch (e) {
      fail(e);
    } finally {
      setBusy("");
    }
  };

  const remove = async () => {
    setBusy("remove");
    setStatus(null);
    try {
      const s = await api.deleteAiSettings();
      setSaved(s);
      setAiConfigured(s.configured);
      setBaseUrl(s.baseUrl);
      setModel(s.model);
      setApiKey("");
      setStatus({ tone: "info", text: "Key removed. AI falls back to built-in suggestions." });
    } catch (e) {
      fail(e);
    } finally {
      setBusy("");
    }
  };

  const canSubmit = !busy && (apiKey.trim() !== "" || !!saved?.configured);

  return (
    <div className="ai-key">
      <label className="field">
        <span>Provider URL</span>
        <input value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder="https://api.example.com/v1" spellCheck={false} />
      </label>
      <label className="field">
        <span>Model</span>
        <input value={model} onChange={(e) => setModel(e.target.value)} placeholder="gpt-4o-mini" spellCheck={false} />
      </label>
      <label className="field">
        <span>API key</span>
        <input
          type="password"
          autoComplete="off"
          value={apiKey}
          onChange={(e) => setApiKey(e.target.value)}
          placeholder={saved?.configured ? `Saved (${saved.keyHint}) · type to replace` : "sk-…"}
          spellCheck={false}
        />
      </label>
      {status && <p className={`ai-key-status ${status.tone}`}>{status.text}</p>}
      <div className="ai-key-actions">
        <button className="btn primary small" disabled={!canSubmit} onClick={() => void save()}>
          {busy === "save" ? "Saving…" : "Save"}
        </button>
        <button className="btn small" disabled={!canSubmit} onClick={() => void test()}>
          {busy === "test" ? "Testing…" : "Test"}
        </button>
        {saved?.configured && (
          <button className="link danger" disabled={!!busy} onClick={() => void remove()}>
            Remove key
          </button>
        )}
      </div>
      <p className="set-note">Works with any OpenAI-compatible provider. Your key is encrypted and never shown again.</p>
    </div>
  );
}
