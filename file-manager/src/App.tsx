import React, { useState } from 'react';
import ScanView from './views/ScanView';
import DuplicatesView from './views/DuplicatesView';
import SearchView from './views/SearchView';

type View = 'scan' | 'duplicates' | 'search';

const NAV: { id: View; label: string; icon: string }[] = [
  { id: 'scan', label: 'Scan', icon: '🔍' },
  { id: 'duplicates', label: 'Duplicates', icon: '📋' },
  { id: 'search', label: 'Search', icon: '🔎' },
];

export default function App() {
  const [view, setView] = useState<View>('scan');

  return (
    <div className="flex h-screen bg-gray-100 font-sans">
      {/* Sidebar */}
      <aside className="w-52 bg-white border-r border-gray-200 flex flex-col py-6 px-3 flex-shrink-0">
        <div className="mb-8 px-3">
          <h1 className="text-lg font-bold text-gray-900">File Manager</h1>
          <p className="text-xs text-gray-400 mt-0.5">Powered by Gemma</p>
        </div>
        <nav className="space-y-1">
          {NAV.map(n => (
            <button
              key={n.id}
              onClick={() => setView(n.id)}
              className={[
                'w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition',
                view === n.id
                  ? 'bg-indigo-50 text-indigo-700'
                  : 'text-gray-600 hover:bg-gray-100',
              ].join(' ')}
            >
              <span>{n.icon}</span>
              {n.label}
            </button>
          ))}
        </nav>
      </aside>

      {/* Main content */}
      <main className="flex-1 overflow-y-auto">
        {view === 'scan' && <ScanView />}
        {view === 'duplicates' && <DuplicatesView />}
        {view === 'search' && <SearchView />}
      </main>
    </div>
  );
}
