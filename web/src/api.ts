import type { Answers, AppSettings, SavedTemplate, SettingsInfo, TemplateItem, CallGraphData, CodeMap, Draft, Dashboard, FileDetail, FolderListing, ExtensionTemplate, Hook, Issue, McpServer, ParsedUpload, Preview, ProjectData, ProjectList, ProjectSummary, Question, ScanData, Spec, Version, VersionDetail, VersionReason } from './types';

export class ApiError extends Error {
  constructor(message: string, public issues: Issue[] = [], public status = 0) {
    super(message);
  }
}

async function send(method: string, url: string, body?: unknown): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch {
    throw new ApiError('Cannot reach the Tailorkit server. Is `tailorkit serve` still running?');
  }
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new ApiError(data.error ?? `Request failed (${res.status})`, data.issues ?? [], res.status);
  }
  return res;
}

export const post = (url: string, body: unknown) => send('POST', url, body);
export const json = async <T>(url: string, body: unknown): Promise<T> => (await post(url, body)).json() as Promise<T>;
const call = async <T>(method: string, url: string, body?: unknown): Promise<T> => (await send(method, url, body)).json() as Promise<T>;
const project = (id: string) => `/api/projects/${encodeURIComponent(id)}`;

export const projectsApi = {
  list: () => call<ProjectList>('GET', '/api/projects'),
  dashboard: (page: number, q: string) => call<Dashboard>('GET', `/api/dashboard?${new URLSearchParams({ page: String(page), q })}`),
  add: (source: { path: string } | { example: true }) => json<{ id: string; created: boolean }>('/api/projects', source),
  open: (id: string) => call<ProjectData>('GET', project(id)),
  saveDraft: (id: string, revision: number, draft: Draft) => call<{ revision: number }>('PUT', `${project(id)}/draft`, { revision, draft }),
  rescan: (id: string) => call<ProjectData>('POST', `${project(id)}/rescan`),
  change: (id: string, change: { name?: string; path?: string }) => call<ProjectSummary>('PATCH', project(id), change),
  remove: (id: string) => call<{ deleted: string }>('DELETE', project(id)),
  map: (id: string) => call<CodeMap>('POST', `${project(id)}/map`),
};

/** Saves the zip a response carries and returns its file name. */
async function download(res: Response): Promise<string> {
  const name = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') ?? '')?.[1] ?? 'tailorkit.zip';
  const url = URL.createObjectURL(await res.blob());
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return name;
}

const versions = (id: string) => `${project(id)}/versions`;

export const versionsApi = {
  list: (id: string) => call<{ versions: Version[] }>('GET', versions(id)),
  create: (id: string, body: { reason: VersionReason; note?: string; revision: number; spec: Spec | null }) =>
    json<Version & { created: boolean }>(versions(id), body),
  show: (id: string, number: number) => call<VersionDetail>('GET', `${versions(id)}/${number}`),
  open: (id: string, number: number) => call<{ project: ProjectData; changedFiles: string[] }>('POST', `${versions(id)}/${number}/open`),
  remove: (id: string, number: number) => call<{ deleted: number }>('DELETE', `${versions(id)}/${number}`),
  export: async (id: string, number: number) => download(await send('POST', `${versions(id)}/${number}/export`)),
};

export const api = {
  browse: (path: string, showHidden = false) => json<FolderListing>('/api/browse', { path, showHidden }),
  scan: (path: string) => json<{ scan: ScanData; spec: Spec; questions: Question[] }>('/api/scan', { path }),
  answers: (spec: Spec, answers: Answers) => json<{ spec: Spec; questions: Question[] }>('/api/answers', { spec, answers }),
  upload: (files: { path: string; data: string }[]) => json<{ items: ParsedUpload[]; hooks: Hook[]; mcpServers: McpServer[]; skipped: string[] }>('/api/upload', { files }),
  preview: (spec: Spec) => json<Preview>('/api/preview', { spec }),
  extensionTemplates: () => call<{ templates: ExtensionTemplate[] }>('GET', '/api/extension-templates'),
  extensionSuggestions: (path: string, autonomy?: string) => json<{ suggestions: { id: string; reason: string }[] }>('/api/extension-suggestions', { path, autonomy }),
  file: (path: string, file: string) => json<FileDetail>('/api/file', { path, file }),
  calls: (path: string, file: string) => json<CallGraphData>('/api/calls', { path, file }),
};

export const templatesApi = {
  list: () => call<{ builtin: SavedTemplate[]; saved: SavedTemplate[] }>('GET', '/api/templates'),
  save: (type: SavedTemplate['type'], name: string, items: TemplateItem[] | (Hook | McpServer)[]) => json<SavedTemplate>('/api/templates', { type, name, items }),
  remove: (id: string) => call<{ deleted: string }>('DELETE', `/api/templates/${encodeURIComponent(id)}`),
};

export const settingsApi = {
  get: () => call<SettingsInfo>('GET', '/api/settings'),
  save: (settings: AppSettings) => call<{ settings: AppSettings }>('PUT', '/api/settings', settings),
  backup: async () => download(await send('POST', '/api/settings/backup')),
  openFolder: () => call<{ opened: string }>('POST', '/api/settings/open-folder'),
  clearCache: () => call<{ cacheBytes: number }>('POST', '/api/settings/clear-cache'),
};
