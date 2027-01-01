import type { Answers, CallGraphData, CodeMap, FileDetail, FolderListing, Issue, ParsedUpload, Preview, Question, ScanData, Spec } from './types';

export class ApiError extends Error {
  constructor(message: string, public issues: Issue[] = []) {
    super(message);
  }
}

export async function post(url: string, body: unknown): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  } catch {
    throw new ApiError('Cannot reach the Tailorkit server. Is `tailorkit serve` still running?');
  }
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new ApiError(data.error ?? `Request failed (${res.status})`, data.issues ?? []);
  }
  return res;
}

export const json = async <T>(url: string, body: unknown): Promise<T> => (await post(url, body)).json() as Promise<T>;

export const api = {
  browse: (path: string, showHidden = false) => json<FolderListing>('/api/browse', { path, showHidden }),
  scan: (path: string) => json<{ scan: ScanData; spec: Spec; questions: Question[] }>('/api/scan', { path }),
  example: () => json<{ scan: ScanData; spec: Spec; questions: Question[] }>('/api/example', {}),
  answers: (spec: Spec, answers: Answers) => json<{ spec: Spec; questions: Question[] }>('/api/answers', { spec, answers }),
  upload: (files: { path: string; data: string }[]) => json<{ items: ParsedUpload[]; skipped: string[] }>('/api/upload', { files }),
  preview: (spec: Spec) => json<Preview>('/api/preview', { spec }),
  map: (path: string) => json<CodeMap>('/api/map', { path }),
  file: (path: string, file: string) => json<FileDetail>('/api/file', { path, file }),
  calls: (path: string, file: string) => json<CallGraphData>('/api/calls', { path, file }),
  async export(spec: Spec): Promise<string> {
    const res = await post('/api/export', { spec });
    const name = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') ?? '')?.[1] ?? 'tailorkit.zip';
    const url = URL.createObjectURL(await res.blob());
    const a = Object.assign(document.createElement('a'), { href: url, download: name });
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return name;
  },
};
