import { hello } from '@campus-nav/core';

// The main screen. For now it only shows a message that comes from packages/core.
export default function App() {
  return (
    <main className="min-h-screen flex flex-col items-center justify-center gap-2 bg-slate-50 p-6 text-center">
      <h1 className="text-2xl font-bold text-slate-800">Campus Nav Studio</h1>
      <p className="text-slate-600">{hello('studio')}</p>
    </main>
  );
}
