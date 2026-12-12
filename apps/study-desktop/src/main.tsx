import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { getCurrentWindow } from "@tauri-apps/api/window";
import "./index.css";
import { ThemeProvider } from "./hooks/useTheme";
import { FocusApp } from "./windows/FocusApp";
import { HistoryApp } from "./windows/HistoryApp";
import { MainApp } from "./windows/MainApp";

const windowLabel = getCurrentWindow().label;
const rootElement = document.getElementById("root");

if (rootElement) {
  createRoot(rootElement).render(
    <StrictMode>
      <ThemeProvider>
        {windowLabel === "focus" ? (
          <FocusApp />
        ) : windowLabel === "history" ? (
          <HistoryApp />
        ) : (
          <MainApp />
        )}
      </ThemeProvider>
    </StrictMode>,
  );
}
