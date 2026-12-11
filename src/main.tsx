import React from "react";
import ReactDOM from "react-dom/client";
import "./lib/prefs"; // theme & font before first render
import App from "./App";
import { bootstrap } from "./sync/engine";
import { setupPwa } from "./pwa";
import { openCapture } from "./components/QuickCapture";

// Load the local copy (IndexedDB) and connect to the server; the app renders
// immediately and shows a splash until the outline is loaded.
void bootstrap();
setupPwa();

// Home-screen shortcut "Quick add" opens /?add=1.
if (new URLSearchParams(location.search).has("add")) {
  history.replaceState(null, "", "/app/");
  setTimeout(openCapture, 300);
}

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
