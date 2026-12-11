import React from "react";
import ReactDOM from "react-dom/client";
import "./lib/prefs"; // theme & font before first render
import App from "./App";
import { bootstrap } from "./sync/engine";

// Load the local copy (IndexedDB) and connect to the server; the app renders
// immediately and shows a splash until the outline is loaded.
void bootstrap();

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
