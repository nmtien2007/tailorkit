import { readStored, writeStored } from '../draft';

/** Where the user put the boxes of a project, shared by the editor and the simulation. */
export type Positions = Record<string, { x: number; y: number }>;

const key = (projectPath: string) => `tailorkit:layout:${projectPath}`;

export const readLayout = (projectPath: string): Positions => readStored<Positions>(key(projectPath)) ?? {};
export const writeLayout = (projectPath: string, positions: Positions | null) => writeStored(key(projectPath), positions);
