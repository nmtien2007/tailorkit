/** The user's work, kept in this browser so a reload does not lose it. One draft per project folder. */
import { noOverrides, type Answers, type Overrides, type Spec } from './types';

const PREFIX = 'tailorkit:draft:';
const LAST = 'tailorkit:last';
/** The parts of the spec the user can change in the wizard. */
const EDITABLE = ['team', 'targets', 'options', 'architecture', 'project'] as const;

export interface Draft {
  savedAt: number;
  step: number;
  spec: Partial<Spec>; // only what differs from the scan
  answers: Answers;
  overrides: Overrides;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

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

export const lastProject = () => readStored<string>(LAST);

export function readDraft(path: string): Draft | null {
  const draft = readStored<Draft>(PREFIX + path);
  return draft?.overrides ? { ...draft, overrides: { ...noOverrides(), ...draft.overrides } } : null;
}

export function forgetDraft(path: string) {
  writeStored(PREFIX + path, null);
  if (lastProject() === path) writeStored(LAST, null);
}

/** False when it could not be stored. Nothing is written while there is nothing to lose. */
export function saveDraft(scanned: Spec, base: Spec, answers: Answers, overrides: Overrides, step: number): boolean {
  const path = scanned.project.path;
  const spec = Object.fromEntries(EDITABLE.filter((k) => !same(base[k], scanned[k])).map((k) => [k, base[k]])) as Partial<Spec>;
  if (!Object.keys(spec).length && !Object.keys(answers).length && same(overrides, noOverrides())) {
    forgetDraft(path);
    return true;
  }
  const draft: Draft = { savedAt: Date.now(), step, spec, answers, overrides };
  return writeStored(PREFIX + path, draft) && writeStored(LAST, path);
}
