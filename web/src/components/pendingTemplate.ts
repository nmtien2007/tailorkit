import type { ExtensionTemplate } from '../types';

/** A flow chosen on the Templates page, waiting for the project's plan to be shown. */
let chosen: string | null = null;

export const chooseTemplate = (id: string) => { chosen = id; };
export const chosenTemplate = () => chosen;
export const forgetTemplate = () => { chosen = null; };

/** The same for a hook or MCP server. */
let extension: ExtensionTemplate | null = null;

export const chooseExtension = (t: ExtensionTemplate) => { extension = t; };
export const chosenExtension = () => extension;
export const forgetExtension = () => { extension = null; };
