import React from 'react';
import { createRoot } from 'react-dom/client';
import '../../ui/styles.css';

function ManagerPlaceholder() {
  return (
    <main className="min-h-screen bg-slate-950 p-8 text-slate-100">
      <h1 className="text-xl font-semibold tracking-tight">
        Shihab Macro Tool — Manager
      </h1>
      <p className="mt-2 text-sm text-slate-400">
        Milestone 1 foundation ready. Full Manager Tab arrives in M2.
      </p>
    </main>
  );
}

const rootElement = document.getElementById('root');
if (rootElement !== null) {
  createRoot(rootElement).render(
    <React.StrictMode>
      <ManagerPlaceholder />
    </React.StrictMode>,
  );
}
