import { applyUpdate, usePwa } from "../pwa";

/** Shown when a new version is ready; reloading is the user's call. */
export function UpdateToast() {
  const needRefresh = usePwa((s) => s.needRefresh);
  if (!needRefresh) return null;
  return (
    <div className="toast" role="status">
      <span>A new version of Forestar is ready.</span>
      <button className="link" onClick={applyUpdate}>
        Reload
      </button>
      <button className="link" onClick={() => usePwa.setState({ needRefresh: false })}>
        Later
      </button>
    </div>
  );
}
