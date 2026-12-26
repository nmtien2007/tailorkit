// No violet or cyan: those two mean "depends on" and "used by" on the edges.
const PALETTE = ['#2dd4bf', '#fb923c', '#60a5fa', '#fb7185', '#fbbf24', '#a3e635', '#f472b6', '#4ade80', '#f87171', '#d6b98c', '#818cf8', '#94a3b8'];

export const folderOf = (file: string) => file.split('/').slice(0, -1).join('/');

/** One colour per folder of the whole project, so a folder keeps its colour in every view. Repeats past the palette. */
export function folderColors(files: string[]) {
  const folders = [...new Set(files.map(folderOf))].sort();
  const colors = new Map(folders.map((f, i) => [f, PALETTE[i % PALETTE.length]]));
  return { folders, colorOf: (file: string) => colors.get(folderOf(file)) ?? PALETTE[PALETTE.length - 1] };
}
