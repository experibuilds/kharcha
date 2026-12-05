import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import "./styles.css";

// remember an invite code from ?join=CODE until after sign-in
const join = new URLSearchParams(location.search).get("join");
if (join) { localStorage.setItem("pendingJoin", join.toUpperCase()); history.replaceState(null, "", "/"); }

if ("serviceWorker" in navigator) addEventListener("load", () => navigator.serviceWorker.register("/sw.js").catch(() => {}));

createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
