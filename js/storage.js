// localStorage persistence: aircraft profiles, mission history, last settings.
import { DEFAULT_PROFILES } from './data.js';

const K = { profiles: 'mmg.profiles', history: 'mmg.history', settings: 'mmg.settings', spawns: 'mmg.spawns' };
const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const write = (k, v) => localStorage.setItem(k, JSON.stringify(v));

export function loadProfiles() {
  const saved = read(K.profiles, null);
  if (!saved) return structuredClone(DEFAULT_PROFILES);
  // keep the user's edits, add new default profiles in their default position
  const merged = DEFAULT_PROFILES.map((d) => saved.find((p) => p.id === d.id) || structuredClone(d));
  return [...merged, ...saved.filter((p) => !DEFAULT_PROFILES.some((d) => d.id === p.id))];
}
export const saveProfiles = (p) => write(K.profiles, p);
export function resetProfiles() { localStorage.removeItem(K.profiles); return loadProfiles(); }

export const loadHistory = () => read(K.history, []);
export function addHistory(m) {
  const h = loadHistory().filter((x) => x.id !== m.id);
  h.unshift(m);
  write(K.history, h.slice(0, 40));
}
export function updateHistory(id, patch) {
  const h = loadHistory().map((x) => (x.id === id ? { ...x, ...patch } : x));
  write(K.history, h);
}
export function deleteHistory(id) { write(K.history, loadHistory().filter((x) => x.id !== id)); }

export const loadSettings = () => read(K.settings, {});
export const saveSettings = (s) => write(K.settings, s);

// spawn spots found in OSM, cached per base + aircraft category (only successful finds)
export const cachedSpawn = (key) => read(K.spawns, {})[key];
export function cacheSpawn(key, spot) {
  const all = read(K.spawns, {});
  all[key] = spot;
  write(K.spawns, all);
}
