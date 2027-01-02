import { useEffect, useState } from 'react';
import { api, ApiError } from './api';
import { KINDS, type Answers, type Kind, type Overrides, type Plan, type PlanItem, type Preview, type Question, type Spec } from './types';

export interface Toolkit {
  spec: Spec | null; // effective spec: base + answers + user's plan edits
  questions: Question[];
  preview: Preview | null;
  loading: boolean;
  error: string | null;
}

/** The planner reads disabled and custom items back from `spec.plan`. */
function planSeed(o: Overrides): Plan | undefined {
  if (!KINDS.some((k) => o.disabled[k].length || o.custom[k].length || Object.keys(o.edited[k]).length)) return undefined;
  const list = (k: Kind): PlanItem[] => {
    const off = new Set(o.disabled[k].filter((i) => i.status === 'disabled').map((i) => i.name));
    // the user's own items must carry a description: the one on record, unless it was rewritten
    const own = (name: string) => {
      const record = o.disabled[k].find((i) => i.name === name);
      return { description: record?.description, whenToUse: record?.whenToUse };
    };
    const edited = Object.entries(o.edited[k]).map(([name, edit]): PlanItem => ({
      name,
      ...(edit.origin === 'imported' ? own(name) : {}),
      ...(edit.origin === 'imported' ? {} : { template: `${k.slice(0, -1)}/${name}` }),
      origin: 'template',
      status: off.has(name) ? 'disabled' : 'active',
      ...edit,
      edited: true,
    }));
    return [...o.disabled[k].filter((i) => !(i.name in o.edited[k])), ...edited, ...o.custom[k]];
  };
  return {
    agents: list('agents'),
    skills: list('skills'),
    commands: list('commands'),
    orchestrator: { enabled: false, reason: 'recomputed by the planner' },
  };
}

/** Everything shown by the wizard (questions, plan, files, issues) is derived here from one input. */
export function useToolkit(base: Spec | null, answers: Answers, overrides: Overrides): Toolkit {
  const [state, setState] = useState<Toolkit>({ spec: null, questions: [], preview: null, loading: false, error: null });

  useEffect(() => {
    if (!base) {
      setState({ spec: null, questions: [], preview: null, loading: false, error: null });
      return;
    }
    let stale = false;
    setState((s) => ({ ...s, loading: true }));
    const timer = setTimeout(async () => {
      try {
        const res = await api.answers(base, answers);
        const plan = planSeed(overrides);
        const spec = { ...res.spec, ...(plan && { plan }), ...(overrides.uploads.length && { uploads: overrides.uploads }),
          ...(overrides.hooks.length && { hooks: overrides.hooks }), ...(overrides.mcp.length && { mcpServers: overrides.mcp }),
          ...(Object.keys(overrides.fileEdits).length && { fileEdits: overrides.fileEdits }) };
        if (stale) return;
        setState((s) => ({ ...s, questions: res.questions }));
        const preview = await api.preview(spec);
        if (!stale) setState({ spec, questions: res.questions, preview, loading: false, error: null });
      } catch (e) {
        // drop spec and preview: never export something that does not match what is on screen
        if (!stale) setState((s) => ({ ...s, spec: null, preview: null, loading: false, error: (e as ApiError).message }));
      }
    }, 250);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [base, answers, overrides]);

  return state;
}
