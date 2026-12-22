// Standalone native transport proof. No account, task store, sync, scheduler,
// Live Activity or production app is imported or mounted in this build.
import React from 'react';
import { createRoot } from 'react-dom/client';
import { TaskPushDiagnostics } from './components/TaskPushDiagnostics';
import './index.css';

createRoot(document.getElementById('root')!).render(
  <main className="min-h-screen bg-background text-foreground p-8 pt-20">
    <h1 className="text-2xl font-semibold">Spacetime Push Test</h1>
    <p className="mt-3 text-sm text-muted-foreground">Isolated transport test. No account data or scheduled notifications are loaded.</p>
    <TaskPushDiagnostics standalone />
  </main>
);
