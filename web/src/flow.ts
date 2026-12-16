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

export interface SimStep {
  nodes: string[];
  edge?: string;
  reverse?: boolean; // the message travels back along the edge
  text: string;
  tokens?: number;
  decision?: boolean; // playback stops: the user has to decide
}

const edgeId = (a: string, b: string) => `${a}>${b}`;

/** Agents a text delegates to, in the order it names them. */
const mentioned = (text: string, agents: string[]) =>
  agents
    .map((a) => ({ a, at: text.indexOf(`\`${a}\` agent`) }))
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
  const orchestrated = plan.orchestrator.enabled && agents.includes('orchestrator');

  nodes.push({ id: 'main', title: 'Main session', subtitle: 'your AI assistant' });
  link('user', 'main');
  for (const c of active('commands')) {
    const id = `command:${c.name}`;
    nodes.push({ id, title: `/${c.name}`, subtitle: 'command' });
    link('main', id);
    const body = itemFile(files, 'commands', c.name)?.content ?? '';
    for (const a of mentioned(body, agents)) link(id, `agent:${a}`, true);
  }
  for (const a of agents) {
    nodes.push({ id: `agent:${a}`, title: a, subtitle: 'agent' });
    if (a === 'orchestrator') link('main', `agent:${a}`);
    else link(orchestrated ? 'agent:orchestrator' : 'main', `agent:${a}`, !orchestrated);
    for (const s of declaredSkills(itemFile(files, 'agents', a)?.content ?? '')) {
      if (skills.includes(s)) link(`agent:${a}`, `skill:${s}`);
    }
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
    .filter((a) => a.status === 'active' && a.name !== 'wiki' && a.name !== 'orchestrator')
    .map((a) => ({ value: `agent:${a.name}`, label: `Ask the ${a.name} agent` }));
  return [...commands, ...agents];
}

/** The designed flow for one scenario. Nothing is executed. */
export function simulate(preview: Preview, scenario: string): SimStep[] {
  const { edges, nodes } = buildGraph(preview);
  if (!nodes.some((n) => n.id === scenario)) return [];
  const has = (a: string, b: string) => edges.find((e) => e.id === edgeId(a, b))?.id;
  const round = preview.estimates.handoff_round ?? 330;
  const brief = Math.round(round * 0.4);
  const [kind, name] = scenario.split(':');

  const steps: SimStep[] = [{ nodes: ['user', 'main'], edge: has('user', 'main'), text: kind === 'command' ? `You type /${name}.` : `You ask for work that matches “${name}”.` }];
  const delegate = (agent: string) => {
    const label = agent.split(':')[1];
    const from = edges.find((e) => e.target === agent && (e.source === scenario || e.source === 'main' || e.source === 'agent:orchestrator'))?.source ?? 'main';
    steps.push({ nodes: [from, agent], edge: has(from, agent), text: `Brief to ${label}: goal, file scope, done criteria (max ~100 words).`, tokens: brief });
    for (const e of edges.filter((e) => e.source === agent && e.target.startsWith('skill:'))) {
      steps.push({ nodes: [agent, e.target], edge: e.id, text: `${label} follows the ${e.target.split(':')[1]} skill.` });
    }
    steps.push({ nodes: [agent, from], edge: has(from, agent), reverse: true, text: 'Report: STATUS, SUMMARY, FINDINGS, NEXT (max ~150 words).', tokens: round - brief });
  };
  if (kind === 'command') {
    steps.push({ nodes: ['main', scenario], edge: has('main', scenario), text: `The main session loads the /${name} instructions.` });
    const targets = edges.filter((e) => e.source === scenario).map((e) => e.target);
    const body = itemFile(preview.files, 'commands', name)?.content ?? '';
    const numbered = [...body.matchAll(/^\d+\. (.+)$/gm)].map((m) => m[1]);
    // a command with numbered steps is played step by step, otherwise only its delegations
    for (const line of numbered) {
      steps.push({ nodes: ['main'], text: line.replaceAll('`', '') });
      mentioned(line, targets.map((t) => t.split(':')[1])).forEach((a) => delegate(`agent:${a}`));
    }
    if (!numbered.length) targets.forEach(delegate);
  } else {
    delegate(scenario);
  }
  steps.push({ nodes: ['main', 'user'], edge: has('user', 'main'), reverse: true, decision: true, text: 'If anything is uncertain: ASK with options and a recommendation. You decide.' });
  if (nodes.some((n) => n.id === 'wiki-files')) {
    steps.push({ nodes: ['main', 'agent:wiki'], edge: has('main', 'agent:wiki') ?? has('agent:orchestrator', 'agent:wiki'), text: 'Your decision is passed to the wiki agent.' });
    steps.push({ nodes: ['agent:wiki', 'wiki-files'], edge: has('agent:wiki', 'wiki-files'), text: 'Recorded as D-xxx; unanswered questions become Q-xxx.' });
  }
  return steps;
}
