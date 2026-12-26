const LANGUAGES: Record<string, { name: string; short: string }> = {
  py: { name: 'Python', short: 'PY' },
  ts: { name: 'TypeScript', short: 'TS' },
  tsx: { name: 'TypeScript', short: 'TS' },
  mts: { name: 'TypeScript', short: 'TS' },
  cts: { name: 'TypeScript', short: 'TS' },
  js: { name: 'JavaScript', short: 'JS' },
  jsx: { name: 'JavaScript', short: 'JS' },
  mjs: { name: 'JavaScript', short: 'JS' },
  cjs: { name: 'JavaScript', short: 'JS' },
  java: { name: 'Java', short: 'JV' },
  go: { name: 'Go', short: 'GO' },
  cs: { name: 'C#', short: 'C#' },
};

export const languageOf = (file: string) => LANGUAGES[file.slice(file.lastIndexOf('.') + 1).toLowerCase()] ?? { name: 'Other', short: '··' };
