import React, { useState } from 'react';
import { getDuplicates, deleteFile, summarise, DuplicateGroup, FileMeta } from '../api';

function formatBytes(b: number) {
  if (b < 1024) return `${b} B`;
  if (b < 1_048_576) return `${(b / 1024).toFixed(1)} KB`;
  return `${(b / 1_048_576).toFixed(1)} MB`;
}

export default function DuplicatesView() {
  const [groups, setGroups] = useState<DuplicateGroup[]>([]);
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState<Record<string, Set<string>>>({});
  const [explanations, setExplanations] = useState<Record<string, string>>({});
  const [explaining, setExplaining] = useState<Record<string, boolean>>({});
  const [deleting, setDeleting] = useState(false);
  const [message, setMessage] = useState('');

  const load = async () => {
    setLoading(true);
    setMessage('');
    try {
      const { data } = await getDuplicates();
      setGroups(data.groups);
      const initial: Record<string, Set<string>> = {};
      data.groups.forEach(g => { initial[g.md5] = new Set(); });
      setSelected(initial);
    } catch (e: unknown) {
      setMessage(`Failed to load duplicates: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setLoading(false);
    }
  };

  const toggle = (md5: string, path: string) => {
    setSelected(prev => {
      const next = new Set(prev[md5]);
      next.has(path) ? next.delete(path) : next.add(path);
      return { ...prev, [md5]: next };
    });
  };

  const selectAllButFirst = (group: DuplicateGroup) => {
    setSelected(prev => ({
      ...prev,
      [group.md5]: new Set(group.files.slice(1).map(f => f.path)),
    }));
  };

  const deleteSelected = async () => {
    const toDelete = groups.flatMap(g => [...(selected[g.md5] ?? [])]);
    if (!toDelete.length) return;
    setDeleting(true);
    let deleted = 0;
    for (const path of toDelete) {
      try { await deleteFile(path); deleted++; } catch { /* skip */ }
    }
    setMessage(`Deleted ${deleted} file(s).`);
    await load();
    setDeleting(false);
  };

  const explainGroup = async (group: DuplicateGroup) => {
    setExplaining(prev => ({ ...prev, [group.md5]: true }));
    setExplanations(prev => ({ ...prev, [group.md5]: '' }));
    try {
      const { data } = await summarise({
        mode: 'duplicates',
        file_paths: group.files.map(f => f.path),
      });
      setExplanations(prev => ({ ...prev, [group.md5]: data.summary }));
    } catch (e: unknown) {
      setExplanations(prev => ({
        ...prev,
        [group.md5]: `Gemma error: ${e instanceof Error ? e.message : String(e)}`,
      }));
    } finally {
      setExplaining(prev => ({ ...prev, [group.md5]: false }));
    }
  };

  const totalSelected = groups.reduce((n, g) => n + (selected[g.md5]?.size ?? 0), 0);

  return (
    <div className="p-6 max-w-4xl mx-auto space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold text-gray-800">Duplicate Files</h1>
        <div className="flex gap-3">
          <button
            onClick={load}
            disabled={loading}
            className="px-4 py-2 bg-indigo-600 text-white rounded-lg text-sm hover:bg-indigo-700 disabled:opacity-50 transition"
          >
            {loading ? 'Loading…' : 'Find Duplicates'}
          </button>
          {totalSelected > 0 && (
            <button
              onClick={deleteSelected}
              disabled={deleting}
              className="px-4 py-2 bg-red-600 text-white rounded-lg text-sm hover:bg-red-700 disabled:opacity-50 transition"
            >
              {deleting ? 'Deleting…' : `Delete ${totalSelected} selected`}
            </button>
          )}
        </div>
      </div>

      {message && (
        <p className="text-sm bg-blue-50 border border-blue-200 text-blue-700 rounded-lg px-4 py-3">{message}</p>
      )}

      {groups.length === 0 && !loading && (
        <p className="text-gray-400 text-sm text-center py-16">
          No duplicates found. Run a scan first, then click "Find Duplicates".
        </p>
      )}

      {groups.map(group => (
        <div key={group.md5} className="bg-white border border-gray-200 rounded-xl shadow-sm p-5 space-y-3">
          {/* group header */}
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-1">
              <span className="text-xs font-mono text-gray-400">MD5: {group.md5}</span>
              <div className="flex gap-2 flex-wrap">
                <span className="text-xs bg-orange-100 text-orange-700 px-2 py-0.5 rounded-full">
                  {group.count} copies · {formatBytes(group.files[0].size)} each
                </span>
                <span className="text-xs bg-red-100 text-red-600 px-2 py-0.5 rounded-full">
                  {formatBytes(group.files[0].size * (group.count - 1))} wasted
                </span>
              </div>
            </div>
            <div className="flex gap-2 flex-shrink-0">
              <button
                onClick={() => selectAllButFirst(group)}
                className="text-xs px-3 py-1 bg-gray-100 text-gray-600 rounded-full hover:bg-gray-200 transition"
              >
                Select dupes
              </button>
              <button
                onClick={() => explainGroup(group)}
                disabled={explaining[group.md5]}
                className="text-xs px-3 py-1 bg-violet-100 text-violet-700 rounded-full hover:bg-violet-200 disabled:opacity-50 transition"
              >
                {explaining[group.md5] ? 'Asking Gemma…' : 'Explain'}
              </button>
            </div>
          </div>

          {/* Gemma explanation — shown before user deletes */}
          {(explanations[group.md5] || explaining[group.md5]) && (
            <div className="bg-violet-50 border border-violet-200 rounded-lg px-4 py-3 text-sm text-gray-700 whitespace-pre-wrap">
              {explaining[group.md5] && !explanations[group.md5]
                ? <span className="text-violet-400 animate-pulse">Gemma is reading the file paths…</span>
                : explanations[group.md5]
              }
            </div>
          )}

          {/* file list */}
          <ul className="divide-y divide-gray-100">
            {group.files.map((f: FileMeta, i: number) => (
              <li key={f.path} className="flex items-center gap-3 py-2">
                <input
                  type="checkbox"
                  checked={selected[group.md5]?.has(f.path) ?? false}
                  onChange={() => toggle(group.md5, f.path)}
                  className="accent-red-500 w-4 h-4 flex-shrink-0"
                />
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium text-gray-800 truncate">
                    {i === 0 && <span className="text-emerald-600 text-xs mr-1.5">[keep]</span>}
                    {f.name}
                  </p>
                  <p className="text-xs text-gray-400 truncate">{f.path}</p>
                </div>
                <span className="text-xs text-gray-400 flex-shrink-0">{f.modified.slice(0, 10)}</span>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}
