import json
import os
import hashlib
import mimetypes
import re
from collections import Counter, defaultdict
from datetime import datetime
from enum import Enum
from pathlib import Path
from typing import Optional

import httpx
from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
import imagehash
from PIL import Image

app = FastAPI(title="Application Scanner API")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

_index: list[dict] = []
_scan_root: str = ""

OLLAMA_URL = "http://localhost:11434/api/generate"
OLLAMA_MODEL = "gemma4:e2b"
IMAGE_EXTENSIONS = {".jpg", ".jpeg", ".png", ".gif", ".bmp", ".webp", ".tiff"}


# ── helpers ──────────────────────────────────────────────────────────────────

def _md5(path: str) -> str:
    h = hashlib.md5()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def _file_meta(path: str) -> dict:
    stat = os.stat(path)
    ext = Path(path).suffix.lower()
    mime, _ = mimetypes.guess_type(path)
    return {
        "path": path,
        "name": Path(path).name,
        "extension": ext,
        "size": stat.st_size,
        "modified": datetime.fromtimestamp(stat.st_mtime).isoformat(),
        "mime": mime or "application/octet-stream",
        "md5": _md5(path),
    }


def _phash(path: str) -> Optional[str]:
    try:
        return str(imagehash.phash(Image.open(path)))
    except Exception:
        return None


def _fmt_size(b: int) -> str:
    if b < 1024:
        return f"{b} B"
    if b < 1_048_576:
        return f"{b / 1024:.1f} KB"
    if b < 1_073_741_824:
        return f"{b / 1_048_576:.1f} MB"
    return f"{b / 1_073_741_824:.2f} GB"


def _compute_stats() -> dict:
    if not _index:
        return {}
    total_size = sum(f["size"] for f in _index)
    ext_counts = Counter(f["extension"] or "no ext" for f in _index)
    top_types = ", ".join(f"{ext}({n})" for ext, n in ext_counts.most_common(5))

    groups: dict[str, list] = defaultdict(list)
    for f in _index:
        groups[f["md5"]].append(f)
    dup_groups = {h: fs for h, fs in groups.items() if len(fs) > 1}
    dup_count = sum(len(v) for v in dup_groups.values())

    largest = max(dup_groups.values(), key=len) if dup_groups else []
    return {
        "file_count": len(_index),
        "total_size": _fmt_size(total_size),
        "total_size_bytes": total_size,
        "top_types": top_types,
        "dup_group_count": len(dup_groups),
        "dup_count": dup_count,
        "largest_name": largest[0]["name"] if largest else "—",
        "largest_count": len(largest),
        "largest_total_size": _fmt_size(sum(f["size"] for f in largest)),
        "largest_wasted": _fmt_size(sum(f["size"] for f in largest[1:])),
    }


def _extract_json(text: str) -> dict:
    """Pull the first JSON object out of a Gemma response (which may include prose)."""
    match = re.search(r'\{[^{}]+\}', text, re.DOTALL)
    if match:
        try:
            return json.loads(match.group())
        except json.JSONDecodeError:
            pass
    return {}


async def _ask_ollama(prompt: str) -> str:
    async with httpx.AsyncClient(timeout=120) as client:
        try:
            resp = await client.post(
                OLLAMA_URL,
                json={"model": OLLAMA_MODEL, "prompt": prompt, "stream": False},
            )
            resp.raise_for_status()
            return resp.json().get("response", "")
        except httpx.HTTPError as e:
            raise HTTPException(status_code=502, detail=f"Ollama error: {e}")


# ── models ────────────────────────────────────────────────────────────────────

class ScanRequest(BaseModel):
    path: str


class SummariseMode(str, Enum):
    scan = "scan"
    duplicates = "duplicates"
    suggest_next = "suggest_next"


class SummariseRequest(BaseModel):
    mode: SummariseMode = SummariseMode.scan
    file_paths: Optional[list[str]] = None


class DeleteRequest(BaseModel):
    path: str


# ── endpoints ────────────────────────────────────────────────────────────────

@app.post("/scan")
def scan(req: ScanRequest):
    """Recursively scan a directory and rebuild the in-memory index."""
    root = Path(req.path)
    if not root.exists():
        raise HTTPException(status_code=404, detail=f"Path not found: {req.path}")
    if not root.is_dir():
        raise HTTPException(status_code=400, detail="Path must be a directory")

    global _index, _scan_root
    _index = []
    _scan_root = str(root)
    errors: list[str] = []

    for entry in root.rglob("*"):
        if entry.is_file():
            try:
                _index.append(_file_meta(str(entry)))
            except (OSError, PermissionError) as e:
                errors.append(f"{entry}: {e}")

    return {
        "scanned": len(_index),
        "errors": errors,
        "root": str(root),
        "stats": _compute_stats(),
    }


@app.get("/files")
def list_files(
    type: Optional[str] = Query(None, description="Filter by extension, e.g. .py"),
    min_size: Optional[int] = Query(None, description="Minimum file size in bytes"),
    max_size: Optional[int] = Query(None, description="Maximum file size in bytes"),
    since: Optional[str] = Query(None, description="ISO date, e.g. 2024-01-01"),
    until: Optional[str] = Query(None, description="ISO date, e.g. 2025-01-01"),
):
    results = list(_index)
    if type:
        ext = type if type.startswith(".") else f".{type}"
        results = [f for f in results if f["extension"] == ext.lower()]
    if min_size is not None:
        results = [f for f in results if f["size"] >= min_size]
    if max_size is not None:
        results = [f for f in results if f["size"] <= max_size]
    if since:
        results = [f for f in results if f["modified"] >= since]
    if until:
        results = [f for f in results if f["modified"] <= until]
    return {"total": len(results), "files": results}


@app.get("/duplicates")
def get_duplicates():
    """Group files by MD5 hash; return only groups with more than one file."""
    groups: dict[str, list[dict]] = defaultdict(list)
    for f in _index:
        groups[f["md5"]].append(f)
    duplicates = [
        {"md5": md5, "count": len(files), "files": files}
        for md5, files in groups.items()
        if len(files) > 1
    ]
    return {"groups": duplicates, "total_groups": len(duplicates)}


@app.get("/dup-images")
def get_duplicate_images(threshold: int = Query(10, description="Max hamming distance to consider similar")):
    """Return groups of visually similar images using perceptual hashing."""
    images = [f for f in _index if Path(f["path"]).suffix.lower() in IMAGE_EXTENSIONS]
    hashed: list[tuple[str, imagehash.ImageHash]] = []
    for f in images:
        ph = _phash(f["path"])
        if ph is not None:
            hashed.append((f["path"], imagehash.hex_to_hash(ph)))

    visited = set()
    groups: list[dict] = []
    for i, (path_a, hash_a) in enumerate(hashed):
        if path_a in visited:
            continue
        group = [path_a]
        for j, (path_b, hash_b) in enumerate(hashed):
            if i == j or path_b in visited:
                continue
            if abs(hash_a - hash_b) <= threshold:
                group.append(path_b)
                visited.add(path_b)
        if len(group) > 1:
            visited.add(path_a)
            groups.append({"count": len(group), "files": group})
    return {"groups": groups, "total_groups": len(groups)}


@app.delete("/file")
def delete_file(req: DeleteRequest):
    """Delete a single file and remove it from the index."""
    p = Path(req.path)
    if not p.exists():
        raise HTTPException(status_code=404, detail="File not found")
    if not p.is_file():
        raise HTTPException(status_code=400, detail="Path is not a file")
    p.unlink()
    global _index
    _index = [f for f in _index if f["path"] != req.path]
    return {"deleted": req.path}


@app.post("/summarise")
async def summarise(req: SummariseRequest):
    """
    Three Gemma modes, all with short structured prompts suited to Gemma 2B:
      scan          — narrative summary of the full scan with stats + recommended action
      duplicates    — plain-English explanation of a duplicate group + which to keep
      suggest_next  — recommend the next folder to scan based on what was found
    """
    if not _index:
        raise HTTPException(status_code=400, detail="No files indexed. Run /scan first.")

    stats = _compute_stats()

    if req.mode == SummariseMode.scan:
        prompt = (
            f"Directory scanned: {_scan_root}\n"
            f"Total files: {stats['file_count']} ({stats['total_size']})\n"
            f"File types: {stats['top_types']}\n"
            f"Duplicates: {stats['dup_count']} files across {stats['dup_group_count']} groups\n"
            f"Largest duplicate set: {stats['largest_count']}x \"{stats['largest_name']}\" "
            f"({stats['largest_total_size']} total, {stats['largest_wasted']} wasted)\n\n"
            f"Write exactly 3 sentences using these numbers: "
            f"(1) what was found, (2) the duplication situation, (3) the recommended action. "
            f"Be specific and direct. No preamble."
        )

    elif req.mode == SummariseMode.duplicates:
        if not req.file_paths:
            raise HTTPException(status_code=400, detail="file_paths required for duplicates mode")
        files = [f for f in _index if f["path"] in req.file_paths][:6]
        file_lines = "\n".join(
            f"  {i+1}. {f['name']}  |  {f['path']}  |  modified {f['modified'][:10]}"
            for i, f in enumerate(files)
        )
        prompt = (
            f"These {len(req.file_paths)} files are exact byte-for-byte duplicates:\n"
            f"{file_lines}\n\n"
            f"Answer in 2 sentences: (1) what these files likely are, "
            f"(2) which one to keep and why (prefer shortest path or most recent date). "
            f"Be direct. No preamble."
        )

    else:  # suggest_next
        prompt = (
            f"Just finished scanning: {_scan_root}\n"
            f"Found: {stats['file_count']} files ({stats['total_size']}), "
            f"top types: {stats['top_types']}, "
            f"{stats['dup_count']} duplicates.\n\n"
            f"Suggest exactly 2 other folders likely worth scanning for cleanup. "
            f"Format: one folder per line as \"<path> — <one-sentence reason>\". "
            f"Use common macOS paths. No preamble."
        )

    summary = await _ask_ollama(prompt)
    return {
        "mode": req.mode,
        "model": OLLAMA_MODEL,
        "summary": summary,
        "stats": stats,
    }


@app.get("/nl-search")
async def nl_search(q: str = Query(..., description="Natural language file query")):
    """
    Parse a natural language query with Gemma, extract structured filters,
    apply them to the index, and return matching files.
    """
    if not _index:
        raise HTTPException(status_code=400, detail="No files indexed. Run /scan first.")

    prompt = (
        f'Convert this file search query to JSON filters. Output valid JSON only — no explanation, no markdown.\n'
        f'Query: "{q}"\n'
        f'JSON schema (use null for any field not mentioned):\n'
        f'{{"extension": ".pdf or null", "min_size_mb": 10.5 or null, "max_size_mb": 100 or null, '
        f'"before_date": "YYYY-MM-DD or null", "after_date": "YYYY-MM-DD or null", '
        f'"name_contains": "string or null"}}'
    )

    raw = await _ask_ollama(prompt)
    filters = _extract_json(raw)

    results = list(_index)

    ext = filters.get("extension")
    if ext and isinstance(ext, str):
        ext = ext if ext.startswith(".") else f".{ext}"
        results = [f for f in results if f["extension"] == ext.lower()]

    min_mb = filters.get("min_size_mb")
    if min_mb is not None:
        try:
            results = [f for f in results if f["size"] >= float(min_mb) * 1_048_576]
        except (TypeError, ValueError):
            pass

    max_mb = filters.get("max_size_mb")
    if max_mb is not None:
        try:
            results = [f for f in results if f["size"] <= float(max_mb) * 1_048_576]
        except (TypeError, ValueError):
            pass

    before = filters.get("before_date")
    if before and isinstance(before, str) and re.match(r"\d{4}-\d{2}-\d{2}", before):
        results = [f for f in results if f["modified"][:10] < before]

    after = filters.get("after_date")
    if after and isinstance(after, str) and re.match(r"\d{4}-\d{2}-\d{2}", after):
        results = [f for f in results if f["modified"][:10] > after]

    name = filters.get("name_contains")
    if name and isinstance(name, str):
        results = [f for f in results if name.lower() in f["name"].lower()]

    return {
        "query": q,
        "parsed_filters": filters,
        "gemma_raw": raw,
        "total": len(results),
        "files": results,
    }


@app.get("/search")
def search(q: str = Query(..., description="Search term matched against name, path, or extension")):
    """Exact substring search against name, path, or extension."""
    term = q.lower()
    results = [
        f for f in _index
        if term in f["name"].lower()
        or term in f["path"].lower()
        or term in f["extension"].lower()
    ]
    return {"query": q, "total": len(results), "files": results}
