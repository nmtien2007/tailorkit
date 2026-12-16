import { json } from '../api';
import type { Spec } from '../types';

export type Split = '' | 'train' | 'test';
export interface BenchQuestion {
  id: string; prompt: string; reference: string; grading: 'exact' | 'keyword' | 'judge';
  keywords_required: string[]; keywords_forbidden: string[]; rubric: string; tags: string[]; split: Split;
}
export interface HistoryEntry {
  id: number; kind: string; status: string; startedAt: string; setVersion: number; commit: string | null;
  toolkit: Source; toolkitHash: string | null; testAccuracy: number | null; spent: number; estimatedFullCost: number | null;
}
export interface BenchState {
  set: { version: number; questions: BenchQuestion[]; locked_splits: Record<string, Split> };
  history: HistoryEntry[];
}
export type Source = 'preview' | 'installed';
export interface Toolkits {
  preview: { files: number; error: string | null; clashes: string[]; hash: string | null };
  installed: { files: number; error: string | null };
}
export interface JobStatus {
  project: string; total: number; done: number; spent: number; running: boolean; stopping: boolean;
  error: string | null; runId: number | null;
}
export interface RunSettings {
  model: string; judgeModel: string; repeats: number; concurrency: number; costCap: number; threshold: number;
  timeout: number; maxTurns: number; exclude: string[]; allow: string[]; dryRun: boolean;
}
export interface SideSummary {
  questions: number; errors: number; accuracy: number; accuracy_by_repeat: number[]; accuracy_sd: number;
  ci_low: number; ci_high: number; tokens: number; cost_usd: number; latency_ms: number;
  latency_median_ms: number; latency_p90_ms: number; ttft_ms: number | null;
}
export interface SplitSummary {
  native: SideSummary | null; tailorkit: SideSummary | null;
  mcnemar: { only_tailorkit: number; only_native: number; p_value: number; significant: boolean };
}
export type SplitName = 'test' | 'train' | 'all';
export interface Row {
  question_id: string; side: 'native' | 'tailorkit'; repeat: number; correct: boolean; answer: string;
  judge_reason: string; error: string | null;
}
export interface RunReport {
  record: {
    id: number; kind: string; status: string; cost_spent?: number; os_isolation: boolean; changed_source_files?: string[];
    splits: Record<string, string>; questions: Record<string, { prompt: string; reference: string }>;
    config: { model: string; repeats: number; threshold: number; cost_cap: number }; estimated_full_cost?: number;
    summary?: { verdict: 'pass' | 'fail' | 'inconclusive'; warnings: string[]; splits: Record<SplitName, SplitSummary> };
  };
  rows: Row[];
  markdown: string;
}

export const benchApi = {
  state: (path: string) => json<BenchState>('/api/bench/state', { path }),
  save: (path: string, version: number, questions: BenchQuestion[]) => json<BenchState>('/api/bench/save', { path, version, questions }),
  importFile: (path: string, filename: string, content: string) => json<BenchState>('/api/bench/import', { path, filename, content }),
  exportFile: (path: string, format: 'csv' | 'json') => json<{ content: string }>('/api/bench/export', { path, format }),
  toolkits: (path: string, spec: Spec | null) => json<Toolkits>('/api/bench/toolkits', { path, spec }),
  run: (path: string, config: RunSettings, source: Source, spec: Spec | null) =>
    json<JobStatus>('/api/bench/run', { path, config, source, spec: source === 'preview' ? spec : null }),
  status: async () => (await fetch('/api/bench/status')).json() as Promise<JobStatus>,
  stop: () => json<JobStatus>('/api/bench/stop', {}),
  report: (path: string, runId: number) => json<RunReport>('/api/bench/report', { path, runId }),
};

export function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
  Object.assign(document.createElement('a'), { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
