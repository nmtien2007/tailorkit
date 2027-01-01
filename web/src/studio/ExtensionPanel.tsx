import { Modal } from '@mantine/core';
import { useState } from 'react';
import { ExtensionLibrary } from '../components/ExtensionLibrary';
import { HookModal, ServerModal } from '../components/Extensions';
import { addedNames, hookTarget, withTemplate } from '../components/extensionTemplates';
import { toolHooks, toolsOf } from '../flow';
import type { Hook, McpServer, Overrides, Preview } from '../types';
import { kindColor } from './FlowCanvas';

const commandOf = (s: McpServer) => s.config.url ?? [s.config.command, ...(s.config.args ?? [])].join(' ');
const runsOf = (h: Hook) => h.handler.command ?? JSON.stringify(h.handler);
export const matchesQuery = (query: string, ...texts: (string | undefined)[]) => texts.some((t) => t?.toLowerCase().includes(query.trim().toLowerCase()));

interface Props {
  targets: string[];
  overrides: Overrides;
  onOverrides: (o: Overrides) => void;
  selected: string | null; // `hook:name` or `mcp:name` when one of these is picked
  onSelect: (id: string | null) => void;
}

/** Hooks and MCP servers in the left column. Picking one only shows it: it is switched on next to what it runs. */
export function ExtensionList({ targets, overrides, onOverrides, selected, onSelect, query }: Props & { query: string }) {
  // an index, -1 for a new one, null when closed
  const [hook, setHook] = useState<number | null>(null);
  const [server, setServer] = useState<number | null>(null);
  const [browsing, setBrowsing] = useState(false);
  const hooks = overrides.hooks.filter((h) => matchesQuery(query, h.name, h.event, runsOf(h)));
  const servers = overrides.mcp.filter((s) => matchesQuery(query, s.name, commandOf(s)));

  const row = (id: string, name: string, on: boolean) => (
    <button key={id} type="button" className={`ev-row st-item st-ext${on ? ' used' : ''}${selected === id ? ' on' : ''}`} aria-pressed={selected === id} title={on ? 'Switched on' : 'Switched off'} onClick={() => onSelect(id)}>
      <i style={{ background: kindColor(id) }} />
      <span>{name}</span>
      <small>{on ? '✓' : 'off'}</small>
    </button>
  );

  return (
    <>
      {(!query || hooks.length > 0) && (
        <div>
          <div className="ev-label">hooks</div>
          {hooks.map((h) => row(`hook:${h.name}`, h.name, h.status !== 'disabled'))}
        </div>
      )}
      {(!query || servers.length > 0) && (
        <div>
          <div className="ev-label">MCP servers</div>
          {servers.map((s) => row(`mcp:${s.name}`, s.name, s.status !== 'disabled'))}
        </div>
      )}
      {!query && (
        <div className="st-ext-add">
          <button type="button" className="wb-btn" onClick={() => setHook(-1)}>+ Hook</button>
          <button type="button" className="wb-btn" onClick={() => setServer(-1)}>+ MCP</button>
          <button type="button" className="wb-btn" onClick={() => setBrowsing(true)}>Library</button>
        </div>
      )}
      <Modal opened={browsing} onClose={() => setBrowsing(false)} title="Hooks and MCP servers to add" size="xl">
        {browsing && <ExtensionLibrary targets={targets} added={addedNames(overrides)} onAdd={(t) => onOverrides(withTemplate(overrides, t))} />}
      </Modal>
      {hook !== null && (
        <HookModal
          targets={targets}
          value={null}
          taken={overrides.hooks.map((h) => h.name)}
          onSave={(v) => {
            onOverrides({ ...overrides, hooks: [...overrides.hooks, v] });
            onSelect(`hook:${v.name}`);
          }}
          onClose={() => setHook(null)}
        />
      )}
      {server !== null && (
        <ServerModal
          targets={targets}
          value={null}
          taken={overrides.mcp.map((s) => s.name)}
          onSave={(v) => {
            onOverrides({ ...overrides, mcp: [...overrides.mcp, v] });
            onSelect(`mcp:${v.name}`);
          }}
          onClose={() => setServer(null)}
        />
      )}
    </>
  );
}

/** What the picked hook or server runs, who it reaches, and the switch. */
export function ExtensionDetails({ targets, overrides, onOverrides, selected, onSelect, preview, agents }: Props & { preview: Preview; agents: string[] }) {
  const [editing, setEditing] = useState(false);
  const [kind, name] = (selected ?? '').split(':');
  const hook = kind === 'hook' ? overrides.hooks.find((h) => h.name === name) : undefined;
  const server = kind === 'mcp' ? overrides.mcp.find((s) => s.name === name) : undefined;
  const value = hook ?? server;
  const builtin = kind === 'hook' ? preview.hooks.find((h) => h.builtin && h.name === name) : undefined;
  if (builtin) {
    return (
      <>
        <b style={{ color: kindColor(selected!) }}>{name}</b>
        <p className="st-hint">{builtin.event} · added with the codebase map</p>
        <div className="ev-label">Runs on your machine</div>
        <pre className="st-run">{runsOf(builtin)}</pre>
        <p className="st-hint">Keeps the map current. To remove it, turn the codebase map off.</p>
      </>
    );
  }
  if (!value) return null;

  const on = value.status !== 'disabled';
  const swap = <T extends { name: string }>(list: T[], next: T | null) => list.flatMap((v) => (v.name !== name ? [v] : next ? [next] : []));
  const putHook = (next: Hook | null) => onOverrides({ ...overrides, hooks: swap(overrides.hooks, next) });
  const putServer = (next: McpServer | null) => onOverrides({ ...overrides, mcp: swap(overrides.mcp, next) });
  const status = on ? ('disabled' as const) : ('active' as const);
  // who sets a hook off follows from the tools each one has
  const reached = hook && on
    ? agents.filter((a) => toolHooks(preview, toolsOf(preview, a)).some((h) => h.name === hook.name))
    : [];

  return (
    <>
      <b style={{ color: kindColor(selected!) }}>{name}</b>
      <p className="st-hint">
        {hook ? [hookTarget(hook) === 'hermes' && 'Hermes (not in the simulation)', hook.event, hook.matcher].filter(Boolean).join(' · ') : 'MCP server'} · switched {on ? 'on' : 'off'}
      </p>
      <div className="ev-label">{server?.config.url ? 'Connects to' : 'Runs on your machine'}</div>
      <pre className="st-run">{hook ? runsOf(hook) : commandOf(server!)}</pre>
      {!!reached.length && <p className="st-hint">Fires for agents: {reached.join(', ')}.</p>}
      {server && (
        <>
          <div className="ev-label">Agents that may use it</div>
          {!agents.length && <p className="st-hint">No agent is switched on.</p>}
          {agents.map((a) => (
            <label key={a} className="st-check">
              <input
                type="checkbox"
                checked={!!server.agents?.includes(a)}
                onChange={(e) => putServer({ ...server, agents: e.target.checked ? [...(server.agents ?? []), a] : (server.agents ?? []).filter((x) => x !== a) })}
              />
              {a}
            </label>
          ))}
          <p className="st-hint">The main session can always use it.</p>
        </>
      )}
      <div className="st-actions">
        <button type="button" className="wb-btn" onClick={() => (hook ? putHook({ ...hook, status }) : putServer({ ...server!, status }))}>
          Switch {on ? 'off' : 'on'}
        </button>
        <button type="button" className="wb-btn" onClick={() => setEditing(true)}>Edit</button>
        <button
          type="button"
          className="wb-btn"
          onClick={() => {
            if (!window.confirm(`Delete ${name}?`)) return;
            if (hook) putHook(null);
            else putServer(null);
            onSelect(null);
          }}
        >
          Delete
        </button>
      </div>
      {editing && hook && (
        <HookModal
          targets={targets}
          value={hook}
          taken={overrides.hooks.filter((h) => h.name !== name).map((h) => h.name)}
          onSave={(v) => {
            putHook(v);
            onSelect(`hook:${v.name}`);
          }}
          onClose={() => setEditing(false)}
        />
      )}
      {editing && server && (
        <ServerModal
          targets={targets}
          value={server}
          taken={overrides.mcp.filter((s) => s.name !== name).map((s) => s.name)}
          agents={agents}
          onSave={(v) => {
            putServer(v);
            onSelect(`mcp:${v.name}`);
          }}
          onClose={() => setEditing(false)}
        />
      )}
    </>
  );
}
