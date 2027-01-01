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
  coreRules?: boolean; // custom agents: false leaves the standard rules out
  uses?: string[]; // links drawn by the user, as "agent:x" or "skill:y", in order
  edited?: boolean;
  body?: string; // instructions written by the user; replaces the suggested ones
}

export type ItemEdit = Partial<Pick<PlanItem, 'origin' | 'description' | 'whenToUse' | 'tools' | 'writeScope' | 'body' | 'uses' | 'coreRules'>>;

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

export interface Spec {
  uploads?: Upload[];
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

/** The user's edits on top of the planner's proposal. */
export interface Overrides {
  disabled: Record<Kind, PlanItem[]>; // switched off or on by the user; `status` says which
  custom: Record<Kind, PlanItem[]>;
  edited: Record<Kind, Record<string, ItemEdit>>; // changes to suggested items, by name
  deleted: Record<Kind, string[]>; // suggested items hidden from the list (also in `disabled`)
  uploads: Upload[];
}

export const noOverrides = (): Overrides => ({
  disabled: { agents: [], skills: [], commands: [] },
  custom: { agents: [], skills: [], commands: [] },
  edited: { agents: {}, skills: {}, commands: {} },
  deleted: { agents: [], skills: [], commands: [] },
  uploads: [],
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
