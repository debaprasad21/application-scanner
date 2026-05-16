import React, { useState, useCallback } from 'react';
import { searchFiles, nlSearch, FileMeta, NlSearchResult } from '../api';

function formatBytes(b: number) {
  if (b < 1024) return `${b} B`;
  if (b < 1_048_576) return `${(b / 1024).toFixed(1)} KB`;
  return `${(b / 1_048_576).toFixed(1)} MB`;
}

const EXT_COLORS: Record<string, string> = {
  '.py': 'bg-blue-100 text-blue-700',
  '.js': 'bg-yellow-100 text-yellow-700',
  '.ts': 'bg-sky-100 text-sky-700',
  '.tsx': 'bg-sky-100 text-sky-700',
  '.json': 'bg-gray-100 text-gray-600',
  '.png': 'bg-pink-100 text-pink-700',
  '.jpg': 'bg-pink-100 text-pink-700',
  '.jpeg': 'bg-pink-100 text-pink-700',
  '.pdf': 'bg-red-100 text-red-700',
  '.md': 'bg-green-100 text-green-700',
};

function ExtBadge({ ext }: { ext: string }) {
  const cls = EXT_COLORS[ext] ?? 'bg-gray-100 text-gray-500';
  return (
    <span className={`text-xs px-2 py-0.5 rounded-full font-mono ${cls}`}>
      {ext || 'no ext'}
    </span>
  );
}

type Mode = 'keyword' | 'gemma';

export default function SearchView() {
  const [mode, setMode] = useState<Mode>('keyword');
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<FileMeta[]>([]);
  const [total, setTotal] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [nlMeta, setNlMeta] = useState<NlSearchResult | null>(null);

  const runSearch = useCallback(async (q: string, m: Mode) => {
    if (!q.trim()) { setResults([]); setTotal(null); setNlMeta(null); return; }
    setLoading(true);
    setError('');
    setNlMeta(null);
    try {
      if (m === 'keyword') {
        const { data } = await searchFiles(q.trim());
        setResults(data.files);
        setTotal(data.total);
      } else {
        const { data } = await nlSearch(q.trim());
        setResults(data.files);
        setTotal(data.total);
        setNlMeta(data);
      }
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      setError(`Search failed: ${msg}`);
      setResults([]);
      setTotal(null);
    } finally {
      setLoading(false);
    }
  }, []);

  const handleKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') runSearch(query, mode);
  };

  const switchMode = (m: Mode) => {
    setMode(m);
    setResults([]);
    setTotal(null);
    setNlMeta(null);
    setError('');
  };

  return (
    <div className="p-6 max-w-4xl mx-auto space-y-5">
      <h1 className="text-2xl font-bold text-gray-800">Search Files</h1>

      {/* mode toggle */}
      <div className="flex gap-1 bg-gray-100 rounded-lg p-1 w-fit">
        {(['keyword', 'gemma'] as Mode[]).map(m => (
          <button
            key={m}
            onClick={() => switchMode(m)}
            className={[
              'px-4 py-1.5 rounded-md text-sm font-medium transition',
              mode === m
                ? 'bg-white shadow text-gray-900'
                : 'text-gray-500 hover:text-gray-700',
            ].join(' ')}
          >
            {m === 'keyword' ? 'Keyword' : '✦ Ask Gemma'}
          </button>
        ))}
      </div>

      {mode === 'gemma' && (
        <p className="text-xs text-violet-600 bg-violet-50 border border-violet-200 rounded-lg px-4 py-2">
          Ask in plain English — e.g. &ldquo;find all PDFs larger than 10MB modified before 2022&rdquo;
          or &ldquo;show me Python files under 5KB&rdquo;
        </p>
      )}

      {/* search bar */}
      <div className="flex gap-3">
        <input
          type="text"
          value={query}
          onChange={e => setQuery(e.target.value)}
          onKeyDown={handleKey}
          placeholder={
            mode === 'keyword'
              ? 'Search by name, path, or extension…'
              : 'e.g. find all PDFs larger than 10MB modified before 2022'
          }
          className="flex-1 border border-gray-300 rounded-lg px-4 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-400"
        />
        <button
          onClick={() => runSearch(query, mode)}
          disabled={loading || !query.trim()}
          className={[
            'px-5 py-2 rounded-lg text-sm text-white disabled:opacity-50 transition',
            mode === 'gemma' ? 'bg-violet-600 hover:bg-violet-700' : 'bg-indigo-600 hover:bg-indigo-700',
          ].join(' ')}
        >
          {loading ? 'Searching…' : 'Search'}
        </button>
      </div>

      {error && (
        <p className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-4 py-3">{error}</p>
      )}

      {/* Gemma parsed filters */}
      {nlMeta && (
        <div className="bg-violet-50 border border-violet-200 rounded-lg px-4 py-3 space-y-1">
          <p className="text-xs font-semibold text-violet-500 uppercase tracking-wide">Gemma interpreted as</p>
          <div className="flex flex-wrap gap-2">
            {Object.entries(nlMeta.parsed_filters)
              .filter(([, v]) => v !== null)
              .map(([k, v]) => (
                <span key={k} className="text-xs bg-white border border-violet-200 text-violet-700 px-2 py-0.5 rounded-full font-mono">
                  {k}: {String(v)}
                </span>
              ))}
          </div>
        </div>
      )}

      {total !== null && (
        <p className="text-sm text-gray-500">
          {total === 0
            ? 'No results found.'
            : `${total} result${total !== 1 ? 's' : ''} for "${query}"`}
        </p>
      )}

      {results.length > 0 && (
        <div className="bg-white border border-gray-200 rounded-xl shadow-sm overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 border-b border-gray-200">
              <tr>
                <th className="text-left px-4 py-3 font-semibold text-gray-600">Name</th>
                <th className="text-left px-4 py-3 font-semibold text-gray-600">Type</th>
                <th className="text-right px-4 py-3 font-semibold text-gray-600">Size</th>
                <th className="text-left px-4 py-3 font-semibold text-gray-600">Modified</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {results.map(f => (
                <tr key={f.path} className="hover:bg-gray-50 transition" title={f.path}>
                  <td className="px-4 py-3">
                    <p className="font-medium text-gray-800 truncate max-w-xs">{f.name}</p>
                    <p className="text-xs text-gray-400 truncate max-w-xs">{f.path}</p>
                  </td>
                  <td className="px-4 py-3"><ExtBadge ext={f.extension} /></td>
                  <td className="px-4 py-3 text-right text-gray-500">{formatBytes(f.size)}</td>
                  <td className="px-4 py-3 text-gray-500">{f.modified.slice(0, 10)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
