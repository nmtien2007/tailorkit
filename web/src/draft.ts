/** Small things kept in this browser. The user's work is on the server; drafts from earlier versions are moved there. */
import { projectsApi } from './api';
import { noOverrides, type Answers, type Overrides, type Spec } from './types';

const PREFIX = 'tailorkit:draft:';
const KEPT = 'tailorkit:old-draft:'; // not moved, because the project already had newer work
const LAST = 'tailorkit:last';

interface OldDraft {
  step: number;
  spec: Partial<Spec>; // only what differs from the scan
  answers: Answers;
  overrides: Overrides;
}

// storage can be full, switched off or hold something old: none of that may break the wizard
export function readStored<T>(key: string): T | null {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null') as T | null;
  } catch {
    return null;
  }
}

export function writeStored(key: string, value: unknown): boolean {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

async function move(path: string) {
  const draft = readStored<OldDraft>(PREFIX + path);
  if (!draft?.overrides) return writeStored(PREFIX + path, null);
  const { id } = await projectsApi.add({ path });
  const project = await projectsApi.open(id);
  if (project.revision > 0) writeStored(KEPT + path, draft);
  else {
    await projectsApi.saveDraft(id, project.revision, {
      spec: { ...project.state.spec, ...draft.spec },
      answers: draft.answers ?? {},
      overrides: { ...noOverrides(), ...draft.overrides },
      step: Math.max(1, draft.step),
    });
  }
  writeStored(PREFIX + path, null);
}

let moving: Promise<void> | null = null;

/** Safe to call again: it runs once at a time. A draft whose folder cannot be scanned stays where it is. */
export function moveOldDrafts(): Promise<void> {
  moving ??= (async () => {
    let paths: string[] = [];
    try {
      paths = Object.keys(localStorage).filter((k) => k.startsWith(PREFIX)).map((k) => k.slice(PREFIX.length));
    } catch {
      return;
    }
    for (const path of paths) await move(path).catch(() => {});
    writeStored(LAST, null);
  })().finally(() => { moving = null; });
  return moving;
}
