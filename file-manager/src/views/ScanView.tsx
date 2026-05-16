import React, { useState } from 'react';
import { scanDirectory, summarise, ScanStats } from '../api';

const PROTECTED_FOLDERS = ['Desktop', 'Documents', 'Downloads'];

function PermissionsPanel({ errorCount }: { errorCount: number | null }) {
  const [open, setOpen] = useState(false);

  const needsAttention = errorCount !== null && errorCount > 0;

  return (
    <div className={`rounded-xl border p-4 space-y-3 ${needsAttention ? 'bg-amber-50 border-amber-300' : 'bg-gray-50 border-gray-200'}`}>
      <button
        onClick={() => setOpen(o => !o)}
        className="w-full flex items-center justify-between text-left"
      >
        <div className="flex items-center gap-2">
          <span className="text-base">{needsAttention ? '⚠️' : '🔐'}</span>
          <span className={`text-sm font-semibold ${needsAttention ? 'text-amber-800' : 'text-gray-700'}`}>
            {needsAttention
              ? `${errorCount} file${errorCount !== 1 ? 's' : ''} skipped — permission issue`
              : 'macOS Permissions'}
          </span>
        </div>
        <span className="text-xs text-gray-400">{open ? '▲ hide' : '▼ show'}</span>
      </button>

      {open && (
        <div className="space-y-3 text-sm">
          <p className="text-gray-600">
            macOS restricts access to <strong>Desktop</strong>, <strong>Documents</strong>, and <strong>Downloads</strong>.
            The app will prompt once per folder. For system folders, grant Full Disk Access.
          </p>

          <div className="space-y-1.5">
            <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Protected folders — auto-prompted</p>
            <div className="flex flex-wrap gap-2">
              {PROTECTED_FOLDERS.map(f => (
                <span key={f} className="text-xs bg-white border border-gray-200 text-gray-600 px-3 py-1 rounded-full">
                  ~/{f}
                </span>
              ))}
            </div>
          </div>

          <div className="bg-white border border-gray-200 rounded-lg p-3 space-y-2">
            <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Full Disk Access — for system folders</p>
            <p className="text-xs text-gray-500">
              Required to scan <code className="bg-gray-100 px-1 rounded">/Library</code>,{' '}
              <code className="bg-gray-100 px-1 rounded">/System</code>, or other restricted paths.
            </p>
            <ol className="text-xs text-gray-600 space-y-1 list-decimal list-inside">
              <li>Click the button below to open Privacy &amp; Security settings</li>
              <li>Select <strong>Full Disk Access</strong> in the left column</li>
              <li>Click the <strong>+</strong> button and add <strong>File Manager</strong></li>
              <li>Restart the app</li>
            </ol>
            <button
              onClick={() => (window as any).electronAPI.openFullDiskAccess()}
              className="mt-1 w-full py-2 bg-gray-800 text-white text-xs rounded-lg hover:bg-gray-900 transition"
            >
              Open Privacy &amp; Security → Full Disk Access
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export default function ScanView() {
  const [folder, setFolder] = useState('');
  const [scanning, setScanning] = useState(false);
  const [stats, setStats] = useState<ScanStats | null>(null);
  const [scanRoot, setScanRoot] = useState('');
  const [scanErrors, setScanErrors] = useState<string[]>([]);
  const [error, setError] = useState('');

  const [summarising, setSummarising] = useState(false);
  const [summary, setSummary] = useState('');

  const [suggesting, setSuggesting] = useState(false);
  const [suggestion, setSuggestion] = useState('');

  const pickFolder = async () => {
    const path = await (window as any).electronAPI.openDirectory();
    if (path) setFolder(path);
  };

  const startScan = async () => {
    if (!folder) return;
    setScanning(true);
    setStats(null);
    setSummary('');
    setSuggestion('');
    setError('');
    setScanErrors([]);
    try {
      const { data } = await scanDirectory(folder);
      setStats(data.stats);
      setScanRoot(data.root);
      setScanErrors(data.errors ?? []);
      fetchSummary();
    } catch (e: unknown) {
      setError(`Scan failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setScanning(false);
    }
  };

  const fetchSummary = async () => {
    setSummarising(true);
    setSummary('');
    try {
      const { data } = await summarise({ mode: 'scan' });
      setSummary(data.summary);
    } catch (e: unknown) {
      setSummary(`Gemma error: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setSummarising(false);
    }
  };

  const fetchSuggestion = async () => {
    setSuggesting(true);
    setSuggestion('');
    try {
      const { data } = await summarise({ mode: 'suggest_next' });
      setSuggestion(data.summary);
    } catch (e: unknown) {
      setSuggestion(`Gemma error: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setSuggesting(false);
    }
  };

  return (
    <div className="p-6 max-w-3xl mx-auto space-y-5">
      <h1 className="text-2xl font-bold text-gray-800">Scan Directory</h1>

      <PermissionsPanel errorCount={stats ? scanErrors.length : null} />

      {/* folder picker */}
      <div className="flex gap-3 items-center">
        <input
          type="text"
          value={folder}
          readOnly
          placeholder="No folder selected"
          className="flex-1 border border-gray-300 rounded-lg px-4 py-2 bg-gray-50 text-sm text-gray-700"
        />
        <button
          onClick={pickFolder}
          className="px-4 py-2 bg-indigo-600 text-white rounded-lg text-sm hover:bg-indigo-700 transition"
        >
          Browse…
        </button>
      </div>

      <button
        onClick={startScan}
        disabled={!folder || scanning}
        className="w-full py-3 bg-emerald-600 text-white font-semibold rounded-lg hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed transition"
      >
        {scanning ? 'Scanning…' : 'Start Scan'}
      </button>

      {scanning && (
        <div className="w-full bg-gray-200 rounded-full h-1.5">
          <div className="bg-emerald-500 h-1.5 rounded-full animate-pulse w-3/4" />
        </div>
      )}

      {error && (
        <p className="text-red-600 bg-red-50 border border-red-200 rounded-lg px-4 py-3 text-sm">{error}</p>
      )}

      {stats && (
        <>
          {/* stat grid */}
          <div className="grid grid-cols-3 gap-3">
            {[
              { label: 'Files', value: stats.file_count.toLocaleString(), color: 'emerald' },
              { label: 'Total size', value: stats.total_size, color: 'blue' },
              { label: 'Dup groups', value: stats.dup_group_count.toString(), color: 'orange' },
            ].map(({ label, value, color }) => (
              <div key={label} className={`bg-${color}-50 border border-${color}-100 rounded-xl p-4 text-center`}>
                <p className={`text-2xl font-bold text-${color}-700`}>{value}</p>
                <p className="text-xs text-gray-500 mt-1">{label}</p>
              </div>
            ))}
          </div>

          <div className="bg-white border border-gray-200 rounded-xl p-4 text-sm space-y-1.5">
            <p className="text-gray-500">
              <span className="font-medium text-gray-700">Root:</span> {scanRoot}
            </p>
            <p className="text-gray-500">
              <span className="font-medium text-gray-700">Top types:</span> {stats.top_types}
            </p>
            <p className="text-gray-500">
              <span className="font-medium text-gray-700">Largest duplicate set:</span>{' '}
              {stats.largest_count}× &quot;{stats.largest_name}&quot; — {stats.largest_total_size} total,{' '}
              <span className="text-red-600">{stats.largest_wasted} wasted</span>
            </p>
          </div>

          {/* Gemma scan summary — auto-loaded */}
          <div className="bg-violet-50 border border-violet-200 rounded-xl p-4 space-y-2">
            <div className="flex items-center justify-between">
              <p className="text-xs font-semibold text-violet-500 uppercase tracking-wide">Gemma says</p>
              <button
                onClick={fetchSummary}
                disabled={summarising}
                className="text-xs text-violet-600 hover:underline disabled:opacity-40"
              >
                {summarising ? 'Thinking…' : 'Refresh'}
              </button>
            </div>
            {summarising && !summary && (
              <p className="text-sm text-violet-400 animate-pulse">Generating summary…</p>
            )}
            {summary && (
              <p className="text-sm text-gray-700 whitespace-pre-wrap leading-relaxed">{summary}</p>
            )}
          </div>

          {/* suggest next folder */}
          <div className="bg-sky-50 border border-sky-200 rounded-xl p-4 space-y-2">
            <div className="flex items-center justify-between">
              <p className="text-xs font-semibold text-sky-500 uppercase tracking-wide">What to scan next</p>
              <button
                onClick={fetchSuggestion}
                disabled={suggesting}
                className="text-xs px-3 py-1 bg-sky-600 text-white rounded-full hover:bg-sky-700 disabled:opacity-40 transition"
              >
                {suggesting ? 'Thinking…' : 'Ask Gemma'}
              </button>
            </div>
            {suggestion && (
              <p className="text-sm text-gray-700 whitespace-pre-wrap leading-relaxed">{suggestion}</p>
            )}
          </div>
        </>
      )}
    </div>
  );
}
