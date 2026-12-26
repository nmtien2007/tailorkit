import { declaredSkills, itemFile } from './toolkitFiles';
import type { Preview } from './types';

export interface FlowNode {
  id: string;
  title: string;
  subtitle: string;
}

export interface FlowEdge {
  id: string;
  source: string;
  target: string;
  inferred: boolean;
}

export type StepKind = 'request' | 'load' | 'work' | 'brief' | 'skill' | 'report' | 'decision' | 'record';

export interface LoadedFile {
  path: string;
  tokens: number;
}

export interface SimStep {
  kind: StepKind;
  from: string;
  to?: string;
  nodes: string[];
  edge?: string;
  reverse?: boolean; // the message travels back along the edge
  text: string;
  message?: Record<string, string>; // the shape of what is passed on; placeholders, not real output
  loads?: LoadedFile[]; // files that enter a context at this step
  tokens?: number; // estimated size of the message
  decision?: boolean; // playback stops: the user has to decide
}

export const stepTokens = (s: SimStep) => (s.tokens ?? 0) + (s.loads ?? []).reduce((sum, f) => sum + f.tokens, 0);

const edgeId = (a: string, b: string) => `${a}>${b}`;

/** Where a text names an item. The user's own files have no fixed wording, so there any whole word counts. */
const position = (text: string, name: string, loose: boolean) => {
  if (!loose) return text.indexOf(`\`${name}\` agent`);
  if (name.length < 4) return text.indexOf(`\`${name}\``);
  return text.search(new RegExp(`(?<![\\w-])${name}(?![\\w-])`));
};

/** Items a text delegates to, in the order it names them. */
const mentioned = (text: string, names: string[], loose = false) =>
  names
    .map((a) => ({ a, at: position(text, a, loose) }))
    .filter((m) => m.at >= 0)
    .sort((x, y) => x.at - y.at)
    .map((m) => m.a);

/** Diagram of the active toolkit, derived from the generated files only. */
export function buildGraph(preview: Preview): { nodes: FlowNode[]; edges: FlowEdge[] } {
  const { plan, files } = preview;
  const active = (k: 'agents' | 'skills' | 'commands') => plan[k].filter((i) => i.status === 'active');
  const nodes: FlowNode[] = [{ id: 'user', title: 'You', subtitle: 'decides when agents are unsure' }];
  const edges: FlowEdge[] = [];
  const link = (source: string, target: string, inferred = false) => {
    if (!edges.some((e) => e.id === edgeId(source, target))) edges.push({ id: edgeId(source, target), source, target, inferred });
  };
  const agents = active('agents').map((a) => a.name);
  const skills = active('skills').map((s) => s.name);

  nodes.push({ id: 'main', title: 'Main session', subtitle: 'your AI assistant' });
  link('user', 'main');
  for (const c of active('commands')) {
    const id = `command:${c.name}`;
    nodes.push({ id, title: `/${c.name}`, subtitle: 'command' });
    link('main', id);
    const file = itemFile(files, 'commands', c.name);
    const own = file?.origin === 'imported';
    for (const a of mentioned(file?.content ?? '', agents, own)) link(id, `agent:${a}`, true);
    if (own) for (const s of mentioned(file.content, skills, true)) link(id, `skill:${s}`, true);
  }
  for (const a of agents) {
    nodes.push({ id: `agent:${a}`, title: a, subtitle: 'agent' });
    link('main', `agent:${a}`, a !== 'orchestrator'); // the orchestrator writes plans; it does not call other agents
    const file = itemFile(files, 'agents', a);
    for (const s of declaredSkills(file?.content ?? '')) {
      if (skills.includes(s)) link(`agent:${a}`, `skill:${s}`);
    }
    if (file?.origin === 'imported') for (const s of mentioned(file.content, skills, true)) link(`agent:${a}`, `skill:${s}`, true);
  }
  for (const s of skills) {
    nodes.push({ id: `skill:${s}`, title: s, subtitle: 'skill' });
    if (!edges.some((e) => e.target === `skill:${s}`)) link('main', `skill:${s}`, true);
  }
  if (agents.includes('wiki')) {
    nodes.push({ id: 'wiki-files', title: 'docs/ai/wiki', subtitle: 'decisions, open questions' });
    link('agent:wiki', 'wiki-files');
  }
  return { nodes, edges };
}

export function scenarios(preview: Preview): { value: string; label: string }[] {
  const commands = preview.plan.commands.filter((c) => c.status === 'active').map((c) => ({ value: `command:${c.name}`, label: `/${c.name}` }));
  const agents = preview.plan.agents
    .filter((a) => a.status === 'active')
    .map((a) => ({ value: `agent:${a.name}`, label: `Ask the ${a.name} agent` }));
  return [...commands, ...agents];
}

/** The designed flow for one scenario. Nothing is executed. */
export function simulate(preview: Preview, scenario: string, request = ''): SimStep[] {
  const { edges, nodes } = buildGraph(preview);
  if (!nodes.some((n) => n.id === scenario)) return [];
  const has = (a: string, b: string) => edges.find((e) => e.id === edgeId(a, b))?.id;
  const round = preview.estimates.handoff_round ?? 330;
  const brief = Math.round(round * 0.4);
  const [kind, name] = scenario.split(':');
  const goal = request.trim() || '<your request>';
  const loads = (k: 'agents' | 'skills' | 'commands', item: string) => {
    const f = itemFile(preview.files, k, item);
    return f ? [{ path: f.path, tokens: f.tokens }] : [];
  };

  const steps: SimStep[] = [{
    kind: 'request',
    from: 'user',
    to: 'main',
    nodes: ['user', 'main'],
    edge: has('user', 'main'),
    text: kind === 'command' ? `You type /${name}${request.trim() ? ` ${request.trim()}` : ''}.` : request.trim() ? `You ask the ${name} agent: “${request.trim()}”` : `You ask for work that matches “${name}”.`,
    message: { request: goal },
  }];
  const delegate = (agent: string) => {
    const label = agent.split(':')[1];
    const from = edges.find((e) => e.target === agent && (e.source === scenario || e.source === 'main'))?.source ?? 'main';
    const scope = preview.plan.agents.find((a) => a.name === label)?.writeScope;
    // the user's own agents follow their own wording: no Tailorkit brief or report format is claimed for them
    const own = itemFile(preview.files, 'agents', label)?.origin === 'imported';
    steps.push({
      kind: 'brief', from, to: agent, nodes: [from, agent], edge: has(from, agent), tokens: brief, loads: loads('agents', label),
      text: own ? `The task is handed to ${label}.` : `Brief to ${label}: goal, file scope, done criteria (max ~100 words).`,
      message: own ? { task: goal } : { goal, fileScope: scope?.join(', ') || '<files to read>', doneCriteria: '<how to know it is done>' },
    });
    for (const e of edges.filter((e) => e.source === agent && e.target.startsWith('skill:'))) {
      const skill = e.target.split(':')[1];
      steps.push({ kind: 'skill', from: agent, to: e.target, nodes: [agent, e.target], edge: e.id, loads: loads('skills', skill), text: `${label} follows the ${skill} skill.` });
    }
    steps.push({
      kind: 'report', from: agent, to: from, nodes: [agent, from], edge: has(from, agent), reverse: true, tokens: round - brief,
      text: own ? `${label} reports back.` : `${label} reports back (max ~150 words).`,
      message: own ? { result: '<what was done>' } : { STATUS: '<status>', SUMMARY: '<what was done>', FINDINGS: '<what was found>', NEXT: '<suggested next step>' },
    });
  };
  if (kind === 'command') {
    steps.push({ kind: 'load', from: 'main', to: scenario, nodes: ['main', scenario], edge: has('main', scenario), loads: loads('commands', name), text: `The main session loads the /${name} instructions.` });
    const targets = edges.filter((e) => e.source === scenario && e.target.startsWith('agent:')).map((e) => e.target);
    for (const e of edges.filter((e) => e.source === scenario && e.target.startsWith('skill:'))) {
      const skill = e.target.split(':')[1];
      steps.push({ kind: 'skill', from: scenario, to: e.target, nodes: [scenario, e.target], edge: e.id, loads: loads('skills', skill), text: `/${name} follows the ${skill} skill.` });
    }
    const file = itemFile(preview.files, 'commands', name);
    const content = file?.content ?? '';
    const own = file?.origin === 'imported';
    const done = new Set<string>();
    const numbered = [...content.matchAll(/^\d+\. (.+)$/gm)].map((m) => m[1]);
    // a command with numbered steps is played step by step, otherwise only its delegations
    for (const line of numbered) {
      steps.push({ kind: 'work', from: 'main', nodes: ['main'], text: line.replaceAll('`', '').replace(/\b_([^_]+)_(?!\w)/g, '$1') });
      // the wiki agent is called at the end, once there is a decision to record
      mentioned(line, targets.map((t) => t.split(':')[1]), own).filter((a) => a !== 'wiki').forEach((a) => {
        done.add(`agent:${a}`);
        delegate(`agent:${a}`);
      });
    }
    // agents a hand-written command names outside its numbered steps still take part
    if (!numbered.length) targets.forEach(delegate);
    else if (own) targets.filter((t) => !done.has(t)).forEach(delegate);
  } else {
    delegate(scenario);
    if (name === 'orchestrator') steps.push({ kind: 'work', from: 'main', nodes: ['main'], text: 'The main session delegates each step of the plan to its owner.' });
  }
  const record: SimStep = { kind: 'record', from: 'agent:wiki', to: 'wiki-files', nodes: ['agent:wiki', 'wiki-files'], edge: has('agent:wiki', 'wiki-files'), text: 'Recorded as D-xxx; unanswered questions become Q-xxx.' };
  // asking the wiki agent is itself the recording
  if (scenario === 'agent:wiki') return [...steps, record];
  // asking the user and recording the answer are Tailorkit's protocol: only shown when one of its agents takes part
  if (preview.ownSetup && !preview.files.some((f) => f.origin === 'template' && f.kind === 'agent')) return steps;
  steps.push({
    kind: 'decision', from: 'main', to: 'user', nodes: ['main', 'user'], edge: has('user', 'main'), reverse: true, decision: true,
    text: 'If anything is uncertain: ASK with options and a recommendation. You decide.',
    message: { ASK: '<question>', options: '<choices>', recommendation: '<suggested choice>' },
  });
  if (nodes.some((n) => n.id === 'wiki-files')) {
    steps.push({ kind: 'record', from: 'main', to: 'agent:wiki', nodes: ['main', 'agent:wiki'], edge: has('main', 'agent:wiki'), loads: loads('agents', 'wiki'), tokens: brief, text: 'Your decision is passed to the wiki agent.' });
    steps.push(record);
  }
  return steps;
}
