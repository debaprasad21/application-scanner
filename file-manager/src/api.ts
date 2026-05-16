import axios from 'axios';

const api = axios.create({ baseURL: 'http://localhost:8000' });

export interface FileMeta {
  path: string;
  name: string;
  extension: string;
  size: number;
  modified: string;
  mime: string;
  md5: string;
}

export interface ScanStats {
  file_count: number;
  total_size: string;
  total_size_bytes: number;
  top_types: string;
  dup_group_count: number;
  dup_count: number;
  largest_name: string;
  largest_count: number;
  largest_total_size: string;
  largest_wasted: string;
}

export interface DuplicateGroup {
  md5: string;
  count: number;
  files: FileMeta[];
}

export interface DupImageGroup {
  count: number;
  files: string[];
}

export type SummariseMode = 'scan' | 'duplicates' | 'suggest_next';

export interface SummariseResult {
  mode: SummariseMode;
  model: string;
  summary: string;
  stats: ScanStats | null;
}

export interface NlSearchResult {
  query: string;
  parsed_filters: Record<string, string | number | null>;
  gemma_raw: string;
  total: number;
  files: FileMeta[];
}

export const scanDirectory = (path: string) =>
  api.post<{ scanned: number; errors: string[]; root: string; stats: ScanStats }>('/scan', { path });

// errors[] from /scan are almost always PermissionError — surface that in the UI

export const listFiles = (params?: {
  type?: string;
  min_size?: number;
  max_size?: number;
  since?: string;
  until?: string;
}) => api.get<{ total: number; files: FileMeta[] }>('/files', { params });

export const getDuplicates = () =>
  api.get<{ groups: DuplicateGroup[]; total_groups: number }>('/duplicates');

export const getDupImages = (threshold = 10) =>
  api.get<{ groups: DupImageGroup[]; total_groups: number }>('/dup-images', {
    params: { threshold },
  });

export const deleteFile = (path: string) =>
  api.delete<{ deleted: string }>('/file', { data: { path } });

export const summarise = (payload: { mode: SummariseMode; file_paths?: string[] }) =>
  api.post<SummariseResult>('/summarise', payload);

export const searchFiles = (q: string) =>
  api.get<{ query: string; total: number; files: FileMeta[] }>('/search', { params: { q } });

export const nlSearch = (q: string) =>
  api.get<NlSearchResult>('/nl-search', { params: { q } });
