export type Kind = 'agents' | 'skills' | 'commands';
export const KINDS: Kind[] = ['agents', 'skills', 'commands'];

export interface Sourced {
  value: unknown;
  source: 'detected' | 'user' | 'default';
  confidence?: number;
  confirmed?: boolean;
  evidence?: string[];
}

export interface Facts {
  languages: { name: string; share: number }[];
  frameworks?: string[];
  packageManagers?: string[];
  commands?: Record<string, string | null>;
  tests?: { present: boolean; frameworks?: string[]; e2e?: boolean };
  ci?: string[];
  monorepo?: boolean;
  modules?: { name: string; path: string }[];
  hasMigrations?: boolean;
  stats?: { files?: number; loc?: number; sampled?: boolean };
}

export interface Team {
  size: number;
  roles?: string[];
  hasQaRole?: boolean;
  review?: 'none' | 'optional' | 'required';
  autonomy?: 'ask-before-write' | 'ask-on-risk';
}

export interface PlanItem {
  name: string;
  template?: string;
  origin: 'template' | 'custom' | 'imported';
  status: 'active' | 'disabled';
  description?: string;
  whenToUse?: string;
  reason?: string;
  tools?: string[];
  writeScope?: string[];
  manualOnly?: boolean;
  model?: Model | ''; // custom agents; absent: the session's model
  coreRules?: boolean; // custom agents: false leaves the standard rules out
  uses?: string[]; // links drawn by the user, as "agent:x" or "skill:y", in order
  edited?: boolean;
  body?: string; // instructions written by the user; replaces the suggested ones
}

export type ItemEdit = Partial<Pick<PlanItem, 'origin' | 'description' | 'whenToUse' | 'tools' | 'writeScope' | 'body' | 'uses' | 'coreRules' | 'model'>>;

export interface Plan {
  agents: PlanItem[];
  skills: PlanItem[];
  commands: PlanItem[];
  orchestrator: { enabled: boolean; score?: number; reason: string };
}

export interface ExistingItem {
  kind: string;
  name: string;
  path: string;
  target: string;
  description?: string;
  references?: { name: string; type: 'declared' | 'inferred' }[];
}

/** An uploaded agent, skill or command: kept as it was written. */
export interface Upload {
  kind: 'agent' | 'skill' | 'command';
  name: string;
  form: 'file' | 'skill';
  text: string;
  files: { path: string; text: string }[];
}

export interface ParsedUpload extends Upload {
  source: string; // path inside what was uploaded
  description: string;
  kindFixed: boolean; // the folder it came from says what it is
}

/** A context file the user rewrote: their text, and the suggestion it was based on. */
export interface FileEdit {
  text: string;
  base: string;
}

export interface Spec {
  uploads?: Upload[];
  fileEdits?: Record<string, FileEdit>; // by path
  schemaVersion: string;
  project: { path: string; name?: string; facts: Facts };
  architecture?: Record<string, unknown>;
  team: Team;
  targets: string[];
  options: { orchestrator: 'auto' | 'on' | 'off'; codebaseMap: 'none' | 'builtin' | 'graphify' };
  answers?: Record<string, Sourced>;
  plan?: Plan;
  existingToolkit?: ExistingItem[];
}

export interface Question {
  id: string;
  group: string;
  ask: string;
  type: 'single-choice' | 'number' | 'list';
  options?: string[] | null;
  default?: string | number | null;
  affects: string[];
  answered: boolean;
  mode: 'ask' | 'confirm' | 'hidden';
  suggested?: string;
  confidence?: number;
  evidence?: string[];
}

export interface ScanData {
  warnings: string[];
  skipped: Record<string, number>;
  notes: string[];
}

export interface Issue {
  level: 'error' | 'warning';
  code: string;
  path: string;
  message: string;
  fix?: string;
}

export interface OutFile {
  path: string;
  kind: string;
  origin: string;
  userOwned: boolean;
  item: string | null; // "<kind>:<name>" of the plan item
  shipped: boolean; // false: the user's own file, unchanged, so not in the zip
  tokens: number;
  content: string;
  diff: string | null;
  suggested: string | null; // set on files the user may rewrite: the text as generated
}

export interface Preview {
  plan: Plan;
  bodies: Record<string, string>; // "<kind>:<name>" -> suggested instructions
  notes: string[];
  conflicts: string[];
  blocked: boolean;
  issues: Issue[];
  warnings: string[];
  estimates: { total: number; handoff_round?: number; agent_descriptions?: number };
  files: OutFile[];
  ownSetup: boolean; // the project has its own agents, skills or commands: nothing is asked or added
  hooks: Hook[]; // the ones switched on, as they are exported
  mcpServers: McpServer[];
  disclaimer: string;
}

export interface CallNode {
  id: string;
  kind: 'function' | 'topic';
  file: string;
  name: string;
  signature: string;
  line: number;
  end: number;
  complexity: number;
  syntax: string;
}

export interface CallGraphData {
  nodes: CallNode[];
  edges: [string, string][];
}

export interface FileDetail {
  content: string;
  imports: string[];
  definitions: { kind: string; signature: string; line: number }[];
}

export interface CodeMap {
  nodes: { id: string; module: string; score: number; betweenness: number; symbols: string[] }[];
  edges: [string, string][];
  modules: { name: string; files: number; symbols: number; path: string }[];
  services: { name: string; root: string; files: number; languages: string[]; entryPoints: string[] }[];
  serviceLinks: { from: string; to: string; kind: 'message' | 'http' | 'import'; count: number; labels: string[] }[];
  channels: { topic: string; brokers: string[]; producers: string[]; consumers: string[]; sites: string[] }[];
  unresolvedMessages: number;
  entryPoints: string[];
  hotspots: string[];
  cycles: string[][];
  unsupported: Record<string, number>;
  warnings: string[];
  truncated: boolean;
}

export type Answers = Record<string, unknown>;

export type HookTarget = 'claude-code' | 'hermes';

export interface Hook {
  name: string;
  target?: HookTarget; // the tool it is written for; without it: Claude Code
  event: string;
  matcher?: string;
  handler: { type: string; command?: string; timeout?: number; [key: string]: unknown };
  status?: 'active' | 'disabled';
  source?: string;
  files?: { path: string; text: string }[];
  builtin?: boolean; // added by Tailorkit (codebase map refresh): shown, not editable
}

export interface McpServer {
  name: string;
  config: { type?: string; command?: string; args?: string[]; url?: string; env?: Record<string, string>; headers?: Record<string, string>; [key: string]: unknown };
  agents?: string[]; // agents allowed to use it; the main session always can
  status?: 'active' | 'disabled';
  source?: string;
}

/** A ready-made hook or server: copied from the official page in `source`, or saved by the user. */
export type ExtensionTemplate = { id: string; title: string; description: string; needs?: string; source?: string } & (
  | { type: 'hook'; hook: Omit<Hook, 'name'> }
  | { type: 'mcp'; server: McpServer }
);

/** The user's edits on top of the planner's proposal. */
export interface Overrides {
  disabled: Record<Kind, PlanItem[]>; // switched off or on by the user; `status` says which
  custom: Record<Kind, PlanItem[]>;
  edited: Record<Kind, Record<string, ItemEdit>>; // changes to suggested items, by name
  deleted: Record<Kind, string[]>; // suggested items hidden from the list (also in `disabled`)
  uploads: Upload[];
  hooks: Hook[];
  mcp: McpServer[];
  fileEdits: Record<string, FileEdit>;
}

export const noOverrides = (): Overrides => ({
  disabled: { agents: [], skills: [], commands: [] },
  custom: { agents: [], skills: [], commands: [] },
  edited: { agents: {}, skills: {}, commands: {} },
  deleted: { agents: [], skills: [], commands: [] },
  uploads: [],
  hooks: [],
  mcp: [],
  fileEdits: {},
});

export interface FolderEntry {
  name: string;
  path: string;
  isDir: boolean;
  modified: number | null; // seconds since the epoch
  tag?: string | null; // language label of a folder
}

export interface Place {
  name: string;
  path: string;
  kind: 'home' | 'folder' | 'drive';
}

export interface FolderListing {
  path: string;
  parent: string | null;
  entries: FolderEntry[];
  places: Place[];
  truncated: boolean;
}

/** What the user has done to a project: saved on the server as they go. */
export interface Draft {
  spec: Spec;
  answers: Answers;
  overrides: Overrides | null; // null: nothing changed
  step: number;
}

export interface ProjectSummary {
  id: string;
  name: string;
  path: string;
  updatedAt: string;
  scannedAt: string;
  revision: number;
  status: 'ok' | 'changed' | 'missing'; // "changed": the folder differs from what was scanned
  latestVersion?: number | null; // only in the project list
}

export interface ProjectList {
  projects: ProjectSummary[];
  dataDir: string;
}

export interface ProjectData extends ProjectSummary {
  state: Draft & { scan: ScanData; scanned: Spec };
  map: CodeMap | null;
}

export type VersionReason = 'manual' | 'export' | 'before-reset' | 'before-open';

/** A read-only milestone of a project. */
export interface Version {
  number: number;
  note: string;
  reason: VersionReason;
  createdAt: string;
  exportable: boolean;
}

/** What exporting a version would give now. */
export interface VersionDetail {
  files: { path: string; content: string }[];
  conflicts: string[];
  blocked: boolean;
  issues: Issue[];
}

export interface ProjectCard extends ProjectSummary {
  files: number | null;
  language: string | null;
  framework: string | null;
  agents: number | null;
  unsaved: boolean; // the draft holds work that no version keeps
  saving: number | null; // tokens against Claude native in the last full benchmark, percent
}

export interface RecentRun {
  id: number;
  projectId: string;
  project: string;
  version: number | null;
  startedAt: string;
  status: string;
  dryRun: boolean;
  repeats: number;
  model: string;
  verdict: 'pass' | 'fail' | 'inconclusive' | null;
  saving: number | null;
  spent: number;
}

export interface Dashboard {
  projects: ProjectCard[]; // one page of those that match the search
  page: number;
  pages: number;
  total: number; // all kept projects
  latestId: string | null; // the most recently changed one
  drafts: Pick<ProjectCard, 'id' | 'name' | 'path' | 'language' | 'framework' | 'updatedAt'>[]; // from all pages
  runs: RecentRun[];
  totals: { versions: number; savedToday: number; saving: number | null; spent: number; runs: number; spentThisMonth: number; monthlyBudget: number };
  dataDir: string;
  version: string;
}

export type Model = 'haiku' | 'sonnet' | 'opus';

export interface TemplateItem {
  kind: Kind;
  item: PlanItem;
}

export interface SavedTemplate {
  id: string;
  type: 'flow' | 'item' | 'hook' | 'mcp';
  name: string;
  description?: string; // built-in ones only
  createdAt?: string; // saved ones only
  items: TemplateItem[];
  extension?: Hook | McpServer; // of a hook or MCP template
}

export interface AppSettings {
  bench: { model: Model; judgeModel: Model; repeats: number; costCap: number; threshold: number };
  agentModel: Model | '';
  coreRules: boolean;
  autoSave: boolean;
  monthlyBudget: number;
  editorFontSize: number;
}

export interface SettingsInfo {
  settings: AppSettings;
  claude: string | null;
  version: string;
  storage: { database: string; databaseBytes: number; dataBytes: number; cache: string; cacheBytes: number };
}
