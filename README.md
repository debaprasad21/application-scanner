# File Manager — AI-Powered Local File Intelligence

> A desktop application that scans your filesystem, finds duplicate files, and lets you talk to your files in plain English — all powered by a local LLM running entirely on your machine. No cloud. No data leaves your device.

---

## The Problem

Modern computers accumulate years of digital clutter: duplicate downloads saved three times in different folders, old project archives that outlived their purpose, screenshots that were never cleaned up, documents copied before a rename. Storage is cheap enough that people stop noticing — until they hit a disk warning, migrate to a new machine, or try to find something they know exists but cannot locate.

Existing tools either require a subscription, upload your files to a cloud service, or are command-line-only utilities that demand technical knowledge. None of them explain *why* something is a duplicate, or *what* to do about it in plain language.

**This application solves that** by combining fast local file indexing with a local LLM (Gemma, running via Ollama) that acts as a smart narrator: it reads the scan results, understands what was found, and tells you exactly what to do — in plain English, with specific file names and byte counts.

---

## The Idea

The core insight is that **the LLM is the narrator, not the scanner**. Heavy lifting — hashing, indexing, deduplication — is done in Python with deterministic algorithms. Gemma only sees compact structured summaries (kept under ~150 tokens to respect Gemma 2B's context window), not raw file lists. This makes responses fast, accurate to the actual numbers, and grounded in reality rather than hallucinated.

The secondary insight is that **natural language is a better interface for file queries than filter forms**. Telling the app "find all PDFs larger than 10MB modified before 2022" should just work — the LLM parses that into structured filters, and the backend applies them to the index. The user sees both the parsed filters (so they can verify) and the matching files.

---

## Architecture

```
┌─────────────────────────────────────────────────────────┐
│                  Electron Desktop App                    │
│  ┌────────────┐  ┌──────────────┐  ┌─────────────────┐  │
│  │ Scan View  │  │ Duplicates   │  │  Search View    │  │
│  │            │  │ View         │  │  (keyword + NL) │  │
│  └─────┬──────┘  └──────┬───────┘  └────────┬────────┘  │
│        │                │                   │           │
│        └────────────────┴───────────────────┘           │
│                         │ axios (HTTP)                   │
└─────────────────────────┼───────────────────────────────┘
                          │ localhost:8000
┌─────────────────────────┼───────────────────────────────┐
│              FastAPI Backend (Python)                    │
│                         │                               │
│  ┌──────────────────────┼──────────────────────────┐    │
│  │        In-Memory File Index                      │    │
│  │  path · name · ext · size · modified · MD5       │    │
│  └──────────────────────┬───────────────────────────┘    │
│                         │                               │
│  ┌──────────┐  ┌────────┴──────┐  ┌──────────────────┐  │
│  │ MD5 Hash │  │ Perceptual    │  │  Filter Engine   │  │
│  │ (dupes)  │  │ Hash (images) │  │  (NL → filters)  │  │
│  └──────────┘  └───────────────┘  └──────────────────┘  │
│                         │                               │
└─────────────────────────┼───────────────────────────────┘
                          │ localhost:11434
┌─────────────────────────┼───────────────────────────────┐
│                  Ollama (local)                          │
│                  gemma4:e2b                              │
│            running entirely on-device                    │
└─────────────────────────────────────────────────────────┘
```

### Backend — `backend/main.py`

A **FastAPI** server that maintains an in-memory index of scanned files. All file operations are synchronous and deterministic; only the Gemma calls are async.

| Endpoint | Method | What it does |
|---|---|---|
| `/scan` | `POST` | Recursively walks a directory, MD5-hashes every file, stores full metadata in the index |
| `/files` | `GET` | Returns the index with optional filters: type, size range, date range |
| `/duplicates` | `GET` | Groups files by MD5 hash, returns only groups with 2+ members |
| `/dup-images` | `GET` | Groups images by perceptual hash (hamming distance threshold) |
| `/file` | `DELETE` | Deletes a file from disk and removes it from the index |
| `/summarise` | `POST` | Sends a compact structured prompt to Gemma, returns narrative (3 modes) |
| `/nl-search` | `GET` | Sends natural language query to Gemma, parses JSON filters, applies to index |
| `/search` | `GET` | Fast substring search across name, path, and extension |

**Gemma prompt modes** (all designed for Gemma 2B's ~4k context):

| Mode | Input to Gemma | Output |
|---|---|---|
| `scan` | Pre-computed stats: file count, size, top types, largest duplicate group | 3-sentence narrative with exact numbers and recommended action |
| `duplicates` | Up to 6 file paths with names and dates | 2 sentences: what they are and which to keep |
| `suggest_next` | Root path + top file types + duplicate count | 2 folder suggestions with one-line reasons |
| `nl-search` | Raw natural language query | JSON filter object (`extension`, `min_size_mb`, `before_date`, etc.) |

### Frontend — `file-manager/`

An **Electron** desktop app (React + TypeScript + Tailwind CSS v4) built with Electron Forge's webpack-typescript template.

```
src/
├── index.ts          Main process: IPC handlers (dialog, shell)
├── preload.ts        Context bridge: exposes electronAPI to renderer
├── renderer.tsx      React entry point
├── App.tsx           Sidebar navigation (Scan / Duplicates / Search)
├── api.ts            Typed axios client for all 8 backend endpoints
├── electron.d.ts     window.electronAPI type declarations
└── views/
    ├── ScanView.tsx        Folder picker → scan → stats grid → Gemma summary → suggest next
    ├── DuplicatesView.tsx  Grouped duplicates → checkbox select → Gemma explain → delete
    └── SearchView.tsx      Keyword search + Ask Gemma (NL) mode with parsed-filter display
```

**IPC bridge** (main process ↔ renderer, fully sandboxed via `contextIsolation: true`):

| IPC channel | Purpose |
|---|---|
| `dialog:openDirectory` | Native folder picker via `dialog.showOpenDialog` |
| `shell:openFullDiskAccess` | Opens macOS Privacy & Security → Full Disk Access directly |

### macOS Permissions

The packaged app declares usage descriptions in `Info.plist` (configured via `forge.config.ts → packagerConfig.extendInfo`):

- `NSDesktopFolderUsageDescription`
- `NSDocumentsFolderUsageDescription`
- `NSDownloadsFolderUsageDescription`

For system folders (`/Library`, `/System`, `/private`), the user is guided in-app to grant Full Disk Access — a button opens System Preferences to the correct pane with one click.

---

## Planning — Build Phases

### Phase 1 — Backend Core
Python FastAPI service with all scanning, hashing, and filtering logic. Stateless between restarts (index lives in memory). Ollama integration via `httpx` async client.

### Phase 2 — LLM Integration
Four structured Gemma prompt modes with compact inputs tuned for Gemma 2B. The `nl-search` endpoint adds a parsing layer that converts natural language into typed filter objects with regex-safe JSON extraction from Gemma's response.

### Phase 3 — Electron + React Frontend
Three-view desktop app: Scan, Duplicates, Search. Tailwind v4 for styling. Full IPC bridge for native OS integration. The Scan view auto-triggers a Gemma summary immediately after indexing completes.

### Phase 4 — macOS Permissions
`extendInfo` plist keys in Forge config for sandboxed folder access. In-app permissions panel that surfaces as an amber warning when scan errors occur, with a one-click path to Full Disk Access settings.

---

## Tech Stack

| Layer | Technology |
|---|---|
| Desktop shell | Electron 35+ (Electron Forge, webpack-typescript) |
| UI | React 19, TypeScript 5, Tailwind CSS v4 |
| HTTP client | axios |
| Backend | Python 3.12, FastAPI, uvicorn |
| File hashing | hashlib (MD5), ImageHash + Pillow (perceptual hash) |
| LLM runtime | Ollama (local) |
| LLM model | `gemma4:e2b` (5.1B Q4_K_M, runs fully on-device) |
| LLM transport | httpx async client, 120s timeout |

---

## Running Instructions

### Prerequisites

- macOS (Apple Silicon recommended)
- Python 3.12
- Node.js 18+
- [Ollama](https://ollama.com) installed and running with `gemma4:e2b` pulled

```bash
# Pull the model if not already downloaded
ollama pull gemma4:e2b
```

### 1 — Start the Backend

```bash
cd backend

# First time: create ARM64 virtualenv and install deps
arch -arm64 python3 -m venv venv
arch -arm64 venv/bin/pip install -r requirements.txt

# Start the server
arch -arm64 venv/bin/uvicorn main:app --port 8000 --reload
```

The API is now live at `http://localhost:8000`.  
Interactive docs: `http://localhost:8000/docs`

> **Why `arch -arm64`?** If your terminal runs under Rosetta (check with `arch`), the prefix forces the native ARM64 Python slice so binary wheels like `pydantic-core` load correctly.

### 2 — Start the Frontend

```bash
cd file-manager
npm install
npm start
```

Electron opens the app window with DevTools attached. The backend must be running first.

### 3 — First Scan

1. Click **Browse…** and pick any folder (e.g. `~/Downloads`)
2. Click **Start Scan** — the index builds and stats appear immediately
3. Gemma auto-generates a plain-English summary of what was found
4. Switch to **Duplicates** → click **Find Duplicates** → click **Explain** on any group before deleting
5. Switch to **Search** → try the **Ask Gemma** mode with a query like:
   > *"find all PDFs larger than 5MB modified before 2023"*

### Build a distributable `.app`

```bash
cd file-manager
npm run package     # produces file-manager/out/
npm run make        # produces platform installers
```

---

## Project Structure

```
application-scanner/
├── backend/
│   ├── main.py            FastAPI server (all endpoints + Gemma prompts)
│   └── requirements.txt
├── file-manager/
│   ├── forge.config.ts    Electron Forge config (plist, webpack, makers)
│   ├── src/
│   │   ├── index.ts       Main process + IPC handlers
│   │   ├── preload.ts     Context bridge
│   │   ├── renderer.tsx   React root
│   │   ├── App.tsx        Navigation shell
│   │   ├── api.ts         Backend API client (typed)
│   │   └── views/
│   │       ├── ScanView.tsx
│   │       ├── DuplicatesView.tsx
│   │       └── SearchView.tsx
│   ├── package.json
│   └── tsconfig.json
└── .gitignore
```

---

## Scaling as a Personal Agent Platform

This application is intentionally built as a **thin shell around a local LLM** — and that makes it a natural foundation for a general-purpose personal agent.

The current architecture already has the key primitives every agent needs:

| Primitive | Current implementation | Agent extension |
|---|---|---|
| **Perception** | File system scan + metadata index | Add watchers for new files, emails, calendar events, browser history |
| **Memory** | In-memory file index | Persist the index to SQLite; add a vector store for semantic recall |
| **Reasoning** | Gemma prompt modes | Add a planner loop: Gemma decides which tool to call next |
| **Action** | Delete file, open System Preferences | Add: move/rename/archive files, send notifications, trigger automations |
| **Language interface** | NL search → structured filters | Extend to: NL → any backend action |

### Example agent tasks this architecture could support

- **"Organise my Downloads"** — scan → group by type and date → propose a folder structure → execute moves after confirmation
- **"Find what's eating my disk"** — scan multiple roots → rank by size → identify the top 10 deletable groups → explain each before removal
- **"Daily cleanup briefing"** — scheduled scan of watched folders → Gemma summarises new duplicates and large files added since yesterday → desktop notification with a report
- **"Archive old projects"** — scan Documents → identify folders untouched for 12+ months → zip and move to an archive volume → update index
- **"Find the file I was working on about X"** — embed file names and paths → vector similarity search → Gemma reranks results by relevance

The FastAPI backend is already structured for this: each endpoint is a self-contained tool, the in-memory index is a shared world-state, and the Ollama integration is a single async function (`_ask_ollama`) that any new endpoint can call.

Adding a new agent capability is: **write one endpoint + write one compact prompt**. The rest — UI, permissions, LLM transport, file operations — is already done.

---

## Why Local LLM?

- **Privacy**: your file names, paths, and contents never leave your machine
- **Speed**: `gemma4:e2b` on Apple Silicon responds in 2–5 seconds for the prompt sizes used here
- **Cost**: zero API fees, no rate limits, works offline
- **Control**: swap the model by changing one constant (`OLLAMA_MODEL` in `main.py`) — any Ollama-compatible model works

---

## Contributing

The backend and frontend are intentionally kept decoupled — you can swap the frontend for a CLI, a web UI, or a REST client without touching the Python code. New Gemma prompt modes are added in `main.py` under the `/summarise` endpoint by extending the `SummariseMode` enum.
