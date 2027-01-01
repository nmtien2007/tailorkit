/** The user's defaults, read once and shared by every screen. */
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { settingsApi } from './api';
import type { AppSettings, SettingsInfo } from './types';

const DEFAULTS: AppSettings = {
  bench: { model: 'sonnet', judgeModel: 'haiku', repeats: 3, costCap: 20, threshold: 90 },
  agentModel: '', coreRules: true, autoSave: true, monthlyBudget: 0, editorFontSize: 13,
};

const Value = createContext<AppSettings>(DEFAULTS);
const About = createContext<SettingsInfo | null>(null); // where the data is, and the version: for the footer
const Change = createContext<(s: AppSettings) => void>(() => {});

export const useSettings = () => useContext(Value);
export const useAbout = () => useContext(About);
export const useSetSettings = () => useContext(Change);

export function SettingsProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState<AppSettings | null>(null);

  const [about, setAbout] = useState<SettingsInfo | null>(null);

  useEffect(() => {
    settingsApi.get().then((res) => { setAbout(res); setSettings(res.settings); }).catch(() => setSettings(DEFAULTS));
  }, []);
  useEffect(() => {
    if (settings) document.documentElement.style.setProperty('--md-size', `${settings.editorFontSize}px`);
  }, [settings]);

  // screens start their forms from these, so they wait for them
  if (!settings) return null;
  return (
    <Change.Provider value={setSettings}>
      <About.Provider value={about}>
        <Value.Provider value={settings}>{children}</Value.Provider>
      </About.Provider>
    </Change.Provider>
  );
}
