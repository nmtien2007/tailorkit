import { declaredSkills, itemFile } from './toolkitFiles';
import type { Hook, Preview } from './types';

const TOOL_EVENTS = ['PreToolUse', 'PermissionRequest', 'PermissionDenied', 'PostToolUse', 'PostToolUseFailure'];
// what the main session, or an agent without a tools line, can use
const ALL_TOOLS = ['Read', 'Grep', 'Glob', 'Edit', 'Write', 'Bash'];

/** Claude Code's matcher rules: plain names are an exact list, anything else is an unanchored regex. */
function matches(matcher: string | undefined, value: string) {
  if (!matcher || matcher === '*') return true;
  if (/^[\w\- ,|]+$/.test(matcher)) return matcher.split(/[|,]/).some((m) => m.trim() === value);
  try {
    return new RegExp(matcher).test(value);
  } catch {
    return false;
  }
}

export function toolsOf(preview: Preview, agent: string) {
  const servers = preview.mcpServers.filter((s) => s.agents?.includes(agent)).map((s) => `mcp__${s.name}__tool`);
  return [...(preview.plan.agents.find((a) => a.name === agent)?.tools ?? ALL_TOOLS), ...servers];
}

export const toolHooks = (preview: Preview, tools: string[]) =>
  preview.hooks.filter((h) => TOOL_EVENTS.includes(h.event) && tools.some((t) => matches(h.matcher, t)));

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

export type StepKind = 'request' | 'load' | 'work' | 'brief' | 'skill' | 'tool' | 'hook' | 'report' | 'decision' | 'record';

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

const FLOW_BLOCK = /<!-- tailorkit:flow:start -->([\s\S]*?)<!-- tailorkit:flow:end -->/;
const MAX_DEPTH = 3; // how deep Claude Code lets agents call agents by default

/** The links that are stated for an item (drawn by the user, or written down in its file), in order. Null: guess them. */
export function statedLinks(preview: Preview, kind: 'agents' | 'commands', name: string): string[] | null {
  const uses = preview.plan[kind].find((i) => i.name === name)?.uses;
  if (uses) return uses;
  const content = itemFile(preview.files, kind, name)?.content ?? '';
  const block = FLOW_BLOCK.exec(content)?.[1];
  if (block === undefined) return null;
  const written = [...block.matchAll(/`([a-z0-9-]+)` (agent|skill)/g)].map((m) => `${m[2]}:${m[1]}`);
  return [...(kind === 'agents' ? declaredSkills(content).map((s) => `skill:${s}`) : []), ...written];
}

/** Diagram of the active toolkit, derived from the generated files and the links the user drew. */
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
  const targets = new Set([...agents.map((a) => `agent:${a}`), ...skills.map((s) => `skill:${s}`)]);
  const linkStated = (source: string, stated: string[]) => stated.filter((t) => t !== source && targets.has(t)).forEach((t) => link(source, t));

  nodes.push({ id: 'main', title: 'Main session', subtitle: 'your AI assistant' });
  link('user', 'main');
  for (const c of active('commands')) {
    const id = `command:${c.name}`;
    nodes.push({ id, title: `/${c.name}`, subtitle: 'command' });
    link('main', id);
    const stated = statedLinks(preview, 'commands', c.name);
    if (stated) {
      linkStated(id, stated);
      continue;
    }
    const file = itemFile(files, 'commands', c.name);
    const own = file?.origin === 'imported';
    for (const a of mentioned(file?.content ?? '', agents, own)) link(id, `agent:${a}`, true);
    if (own) for (const s of mentioned(file.content, skills, true)) link(id, `skill:${s}`, true);
  }
  for (const a of agents) {
    nodes.push({ id: `agent:${a}`, title: a, subtitle: 'agent' });
    link('main', `agent:${a}`, a !== 'orchestrator'); // the orchestrator writes plans; it does not call other agents
    const stated = statedLinks(preview, 'agents', a);
    if (stated) {
      linkStated(`agent:${a}`, stated);
      continue;
    }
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
  for (const s of preview.mcpServers) {
    const id = `mcp:${s.name}`;
    nodes.push({ id, title: s.name, subtitle: s.config.url ?? [s.config.command, ...(s.config.args ?? [])].join(' ') });
    const users = (s.agents ?? []).filter((a) => agents.includes(a));
    if (users.length) users.forEach((a) => link(`agent:${a}`, id));
    else link('main', id);
  }
  for (const h of preview.hooks) {
    const id = `hook:${h.name}`;
    nodes.push({ id, title: h.name, subtitle: h.matcher ? `${h.event} · ${h.matcher}` : h.event });
    link('main', id);
    // which agents will set off a hook follows from their tools, so it is drawn as inferred
    for (const a of agents) if (toolHooks(preview, toolsOf(preview, a)).includes(h)) link(`agent:${a}`, id, true);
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

  const fired = new Set<string>();
  const hook = (h: Hook, from: string, text: string) => {
    const id = `hook:${h.name}`;
    fired.add(h.name);
    steps.push({
      kind: 'hook', from, to: id, nodes: [from, id], edge: has(from, id) ?? has('main', id), text: `Hook ${h.name} ${text}.`,
      message: { event: h.event, ...(h.matcher && { matcher: h.matcher }), runs: h.handler.command ?? h.handler.type },
    });
  };
  const on = (event: string, from: string, text: string, value?: string) =>
    preview.hooks.filter((h) => h.event === event && (value === undefined || matches(h.matcher, value))).forEach((h) => hook(h, from, text));
  const call = (from: string, server: string) =>
    steps.push({ kind: 'tool', from, to: `mcp:${server}`, nodes: [from, `mcp:${server}`], edge: has(from, `mcp:${server}`), text: `${from === 'main' ? 'The main session' : from.split(':')[1]} can call the ${server} MCP server.` });
  const steps: SimStep[] = [];
  on('SessionStart', 'main', 'runs as the session starts');
  steps.push({
    kind: 'request',
    from: 'user',
    to: 'main',
    nodes: ['user', 'main'],
    edge: has('user', 'main'),
    text: kind === 'command' ? `You type /${name}${request.trim() ? ` ${request.trim()}` : ''}.` : request.trim() ? `You ask the ${name} agent: “${request.trim()}”` : `You ask for work that matches “${name}”.`,
    message: { request: goal },
  });
  on('UserPromptSubmit', 'main', 'runs on your prompt');
  /** Events not tied to a moment above still have to show up; then the session is over. */
  const end = () => {
    for (const s of preview.mcpServers) if (!(s.agents ?? []).some((a) => has(`agent:${a}`, `mcp:${s.name}`))) call('main', s.name);
    for (const h of toolHooks(preview, [...ALL_TOOLS, ...preview.mcpServers.map((s) => `mcp__${s.name}__tool`)])) {
      if (!fired.has(h.name)) hook(h, 'main', `runs whenever the session uses ${h.matcher || 'a tool'}`);
    }
    on('Stop', 'main', 'runs when the answer is finished');
    on('SessionEnd', 'main', 'runs as the session ends');
    preview.hooks.filter((h) => !fired.has(h.name) && !TOOL_EVENTS.includes(h.event) && !['SubagentStart', 'SubagentStop', 'Notification'].includes(h.event))
      .forEach((h) => hook(h, 'main', `runs on ${h.event}`));
    return steps;
  };
  const follow = (from: string, skill: { id: string; target: string }, who: string) => {
    const item = skill.target.split(':')[1];
    steps.push({ kind: 'skill', from, to: skill.target, nodes: [from, skill.target], edge: skill.id, loads: loads('skills', item), text: `${who} follows the ${item} skill.` });
  };
  const delegate = (agent: string, caller?: string, path: string[] = []) => {
    const label = agent.split(':')[1];
    const from = caller ?? edges.find((e) => e.target === agent && (e.source === scenario || e.source === 'main'))?.source ?? 'main';
    const scope = preview.plan.agents.find((a) => a.name === label)?.writeScope;
    // the user's own agents follow their own wording: no Tailorkit brief or report format is claimed for them
    const own = itemFile(preview.files, 'agents', label)?.origin === 'imported' || preview.plan.agents.find((a) => a.name === label)?.coreRules === false;
    steps.push({
      kind: 'brief', from, to: agent, nodes: [from, agent], edge: has(from, agent), tokens: brief, loads: loads('agents', label),
      text: own ? `The task is handed to ${label}.` : `Brief to ${label}: goal, file scope, done criteria (max ~100 words).`,
      message: own ? { task: goal } : { goal, fileScope: scope?.join(', ') || '<files to read>', doneCriteria: '<how to know it is done>' },
    });
    on('SubagentStart', agent, `runs as ${label} starts`, label);
    preview.mcpServers.filter((s) => s.agents?.includes(label)).forEach((s) => call(agent, s.name));
    const mine = toolHooks(preview, toolsOf(preview, label));
    mine.filter((h) => !h.event.startsWith('PostToolUse')).forEach((h) => hook(h, agent, `runs before ${label} uses ${h.matcher || 'a tool'}`));
    for (const e of edges.filter((e) => e.source === agent)) {
      if (e.target.startsWith('skill:')) follow(agent, e, label);
      // an agent calling agents, as far as Claude Code would go and never round in a circle
      else if (e.target.startsWith('agent:') && path.length + 1 < MAX_DEPTH && !path.includes(e.target) && e.target !== scenario) delegate(e.target, agent, [...path, agent]);
    }
    mine.filter((h) => h.event.startsWith('PostToolUse')).forEach((h) => hook(h, agent, `runs after ${label} uses ${h.matcher || 'a tool'}`));
    on('SubagentStop', agent, `runs as ${label} finishes`, label);
    steps.push({
      kind: 'report', from: agent, to: from, nodes: [agent, from], edge: has(from, agent), reverse: true, tokens: round - brief,
      text: own ? `${label} reports back.` : `${label} reports back (max ~150 words).`,
      message: own ? { result: '<what was done>' } : { STATUS: '<status>', SUMMARY: '<what was done>', FINDINGS: '<what was found>', NEXT: '<suggested next step>' },
    });
  };
  if (kind === 'command') {
    steps.push({ kind: 'load', from: 'main', to: scenario, nodes: ['main', scenario], edge: has('main', scenario), loads: loads('commands', name), text: `The main session loads the /${name} instructions.` });
    const out = edges.filter((e) => e.source === scenario);
    if (statedLinks(preview, 'commands', name)) {
      for (const e of out) {
        if (e.target.startsWith('agent:')) delegate(e.target);
        else follow(scenario, e, `/${name}`);
      }
    } else {
      const targets = out.filter((e) => e.target.startsWith('agent:')).map((e) => e.target);
      out.filter((e) => e.target.startsWith('skill:')).forEach((e) => follow(scenario, e, `/${name}`));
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
      if (!numbered.length) targets.forEach((t) => delegate(t));
      else if (own) targets.filter((t) => !done.has(t)).forEach((t) => delegate(t));
    }
  } else {
    delegate(scenario);
    if (name === 'orchestrator') steps.push({ kind: 'work', from: 'main', nodes: ['main'], text: 'The main session delegates each step of the plan to its owner.' });
  }
  const record: SimStep = { kind: 'record', from: 'agent:wiki', to: 'wiki-files', nodes: ['agent:wiki', 'wiki-files'], edge: has('agent:wiki', 'wiki-files'), text: 'Recorded as D-xxx; unanswered questions become Q-xxx.' };
  // asking the wiki agent is itself the recording
  if (scenario === 'agent:wiki') {
    steps.push(record);
    return end();
  }
  // asking the user and recording the answer are Tailorkit's protocol: only shown when one of its agents takes part
  if (preview.ownSetup && !preview.files.some((f) => f.origin === 'template' && f.kind === 'agent')) return end();
  steps.push({
    kind: 'decision', from: 'main', to: 'user', nodes: ['main', 'user'], edge: has('user', 'main'), reverse: true, decision: true,
    text: 'If anything is uncertain: ASK with options and a recommendation. You decide.',
    message: { ASK: '<question>', options: '<choices>', recommendation: '<suggested choice>' },
  });
  on('Notification', 'main', 'runs as Claude Code notifies you');
  if (nodes.some((n) => n.id === 'wiki-files')) {
    steps.push({ kind: 'record', from: 'main', to: 'agent:wiki', nodes: ['main', 'agent:wiki'], edge: has('main', 'agent:wiki'), loads: loads('agents', 'wiki'), tokens: brief, text: 'Your decision is passed to the wiki agent.' });
    steps.push(record);
  }
  return end();
}
