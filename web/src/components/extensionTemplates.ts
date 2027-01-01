/** Hooks and MCP servers to start from: the ready-made ones and the ones the user saved, in one shape. */
import { api, templatesApi } from '../api';
import { addExtensions } from '../overrides';
import type { ExtensionTemplate, Hook, HookTarget, McpServer, Overrides, SavedTemplate } from '../types';

export const templateName = (t: ExtensionTemplate) => (t.type === 'hook' ? t.id : t.server.name);
export const hookTarget = (h: { target?: HookTarget }): HookTarget => h.target ?? 'claude-code';
/** Servers go to every tool; a hook only to the one it is written for. */
export const fits = (t: ExtensionTemplate, targets: string[]) => t.type !== 'hook' || targets.includes(hookTarget(t.hook));
export const addedNames = (o: Overrides) => [...o.hooks.map((h) => h.name), ...o.mcp.map((s) => s.name)];
/** The project with a template in it, switched off. */
export const withTemplate = (o: Overrides, t: ExtensionTemplate) =>
  (t.type === 'hook' ? addExtensions(o, [{ ...t.hook, name: t.id }], []) : addExtensions(o, [], [t.server]));

export const runs = (t: ExtensionTemplate) => {
  if (t.type === 'hook') return t.hook.handler.command ?? JSON.stringify(t.hook.handler);
  const { url, command, args = [] } = t.server.config;
  return url ?? [command, ...args].join(' ');
};

/** A saved hook goes by its own name, as a built-in one goes by its id. */
export function savedExtension(t: SavedTemplate): ExtensionTemplate {
  if (t.type === 'hook') {
    const hook = t.extension as Hook;
    return { id: hook.name, title: t.name, description: `Runs on ${hook.event}${hook.matcher ? ` for ${hook.matcher}` : ''}.`, type: 'hook', hook };
  }
  const server = t.extension as McpServer;
  return { id: server.name, title: t.name, description: server.config.url ? 'A remote MCP server.' : 'An MCP server run on your machine.', type: 'mcp', server };
}

export async function allExtensions() {
  const [builtin, kept] = await Promise.all([api.extensionTemplates(), templatesApi.list()]);
  return [...builtin.templates, ...kept.saved.filter((t) => t.extension).map(savedExtension)];
}
