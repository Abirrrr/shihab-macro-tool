import React from 'react';
import { createRoot } from 'react-dom/client';
import '../../ui/styles.css';

function PopupPlaceholder() {
  return (
    <main className="w-80 bg-slate-950 p-4 text-slate-100">
      <h1 className="text-sm font-semibold tracking-tight">
        Shihab Macro Tool
      </h1>
      <p className="mt-1 text-xs text-slate-400">
        Milestone 1 foundation ready. Full Popup and Manager UI arrive in M2.
      </p>
    </main>
  );
}

const rootElement = document.getElementById('root');
if (rootElement !== null) {
  createRoot(rootElement).render(
    <React.StrictMode>
      <PopupPlaceholder />
    </React.StrictMode>,
  );
}
