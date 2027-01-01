const TABS = [['home', 'Home', '#/'], ['templates', 'Templates', '#/templates'], ['settings', 'Settings', '#/settings']] as const;

/** The header tabs of the screens that are not about one project. */
export function AppTabs({ current, go }: { current: (typeof TABS)[number][0]; go: (hash: string) => void }) {
  return (
    <>
      {TABS.map(([id, label, hash]) => (
        <button key={id} type="button" className="header-tab" aria-current={id === current ? 'page' : undefined} onClick={() => go(hash)}>{label}</button>
      ))}
    </>
  );
}
