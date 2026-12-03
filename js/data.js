// Static data: regions, aircraft profiles, difficulty, mission types, weather.

// Curated heli-friendly regions for "I'm feeling lucky" and the region picker.
// Base coordinates are approximate airport/heliport reference points. `spawn` holds
// OSM-derived helipad/parking spots (per aircraft category) for the Mission Hub spawn;
// bases without one get a live lookup at generation time.
export const REGIONS = [
  { id: 'allgaeu', name: 'Allgäu & Bavarian Alps', country: 'DE', terrain: ['mountain', 'forest', 'water'], alpine: true,
    base: { icao: 'EDJA', name: 'Memmingen', lat: 47.9888, lon: 10.2395,
      spawn: { heli: { lat: 47.986353, lon: 10.236684, kind: 'helipad', label: "helipad" }, plane: { lat: 47.988979, lon: 10.233417, kind: 'parking', label: "parking position 1" } } } },
  { id: 'bodensee', name: 'Lake Constance', country: 'DE/CH/AT', terrain: ['water', 'forest'], alpine: false,
    base: { icao: 'EDNY', name: 'Friedrichshafen', lat: 47.6713, lon: 9.5115,
      spawn: { heli: { lat: 47.674541, lon: 9.51029, kind: 'helipad', label: "helipad" }, plane: { lat: 47.672127, lon: 9.519975, kind: 'parking', label: "parking position 206" } } } },
  { id: 'blackforest', name: 'Black Forest', country: 'DE', terrain: ['forest', 'mountain'], alpine: false,
    base: { icao: 'EDTF', name: 'Freiburg', lat: 48.0228, lon: 7.8325,
      spawn: { heli: { lat: 48.020702, lon: 7.836329, kind: 'helipad', label: "helipad" }, plane: { lat: 48.022682, lon: 7.835006, kind: 'apron', label: "apron" } } } },
  { id: 'tyrol', name: 'Tyrol / Inn Valley', country: 'AT', terrain: ['mountain', 'forest'], alpine: true,
    base: { icao: 'LOWI', name: 'Innsbruck', lat: 47.2602, lon: 11.3439,
      spawn: { heli: { lat: 47.257295, lon: 11.3455, kind: 'apron', label: "apron" }, plane: { lat: 47.257295, lon: 11.3455, kind: 'apron', label: "apron" } } } },
  { id: 'valais', name: 'Valais / Rhône Valley', country: 'CH', terrain: ['mountain'], alpine: true,
    base: { icao: 'LSGS', name: 'Sion', lat: 46.2196, lon: 7.3268,
      spawn: { heli: { lat: 46.218167, lon: 7.327189, kind: 'helipad', label: "helipad \"Parking Heli 72\"" }, plane: { lat: 46.218317, lon: 7.328245, kind: 'parking', label: "parking position E" } } } },
  { id: 'zermatt', name: 'Zermatt & Matterhorn', country: 'CH', terrain: ['mountain'], alpine: true,
    base: { icao: 'LSEZ', name: 'Zermatt Heliport', lat: 46.0294, lon: 7.7531,
      spawn: { heli: { lat: 46.029439, lon: 7.753133, kind: 'helipad', label: "helipad" }, plane: { lat: 46.029277, lon: 7.75331, kind: 'apron', label: "apron" } } } },
  { id: 'montblanc', name: 'Mont Blanc / Haute-Savoie', country: 'FR', terrain: ['mountain', 'forest'], alpine: true,
    base: { icao: 'LFHM', name: 'Megève Altiport', lat: 45.8208, lon: 6.6522,
      spawn: { plane: { lat: 45.820075, lon: 6.650525, kind: 'apron', label: "apron" } } } },
  { id: 'dolomites', name: 'Dolomites', country: 'IT', terrain: ['mountain', 'forest'], alpine: true,
    base: { icao: 'LIPB', name: 'Bolzano', lat: 46.4602, lon: 11.3264,
      spawn: { plane: { lat: 46.462517, lon: 11.328215, kind: 'parking', label: "parking position 201" } } } },
  { id: 'corsica', name: 'Corsica', country: 'FR', terrain: ['mountain', 'forest', 'coast'], alpine: false,
    base: { icao: 'LFKJ', name: 'Ajaccio', lat: 41.9236, lon: 8.8029 } },
  { id: 'highlands', name: 'Scottish Highlands', country: 'GB', terrain: ['mountain', 'water', 'coast'], alpine: false,
    base: { icao: 'EGPE', name: 'Inverness', lat: 57.5425, lon: -4.0475 } },
  { id: 'lakedistrict', name: 'Lake District', country: 'GB', terrain: ['mountain', 'water'], alpine: false,
    base: { icao: 'EGNC', name: 'Carlisle', lat: 54.9375, lon: -2.8092 } },
  { id: 'fjords', name: 'Norwegian Fjords (Sogn)', country: 'NO', terrain: ['mountain', 'water', 'coast'], alpine: true,
    base: { icao: 'ENSG', name: 'Sogndal', lat: 61.1561, lon: 7.1378 } },
  { id: 'iceland', name: 'Southwest Iceland', country: 'IS', terrain: ['mountain', 'water', 'coast'], alpine: true,
    base: { icao: 'BIRK', name: 'Reykjavík', lat: 64.1300, lon: -21.9406 } },
  { id: 'madeira', name: 'Madeira', country: 'PT', terrain: ['mountain', 'forest', 'coast'], alpine: false,
    base: { icao: 'LPMA', name: 'Madeira', lat: 32.6979, lon: -16.7745 } },
  { id: 'grandcanyon', name: 'Grand Canyon', country: 'US', terrain: ['mountain', 'forest'], alpine: false,
    base: { icao: 'KGCN', name: 'Grand Canyon Natl Park', lat: 35.9524, lon: -112.1470 } },
  { id: 'bigsur', name: 'Monterey & Big Sur', country: 'US', terrain: ['coast', 'forest', 'mountain'], alpine: false,
    base: { icao: 'KMRY', name: 'Monterey', lat: 36.5870, lon: -121.8430 } },
  { id: 'juneau', name: 'Juneau Icefields', country: 'US', terrain: ['mountain', 'water', 'coast'], alpine: true,
    base: { icao: 'PAJN', name: 'Juneau', lat: 58.3550, lon: -134.5763 } },
  { id: 'kauai', name: 'Kauai', country: 'US', terrain: ['mountain', 'coast', 'forest'], alpine: false,
    base: { icao: 'PHLI', name: 'Lihue', lat: 21.9760, lon: -159.3390 } },
  { id: 'queenstown', name: 'Queenstown / Southern Alps', country: 'NZ', terrain: ['mountain', 'water'], alpine: true,
    base: { icao: 'NZQN', name: 'Queenstown', lat: -45.0211, lon: 168.7392 } },
  { id: 'vancouver', name: 'Vancouver & Sea-to-Sky', country: 'CA', terrain: ['mountain', 'water', 'coast', 'forest'], alpine: true,
    base: { icao: 'CYVR', name: 'Vancouver', lat: 49.1939, lon: -123.1844 } },
];

// Equipment states: 'mmh' = real Mission Hub integration, 'emulated' = generator
// simulates the task with hover/landing triggers, 'none' = not available.
export const DEFAULT_PROFILES = [
  {
    id: 'h125', name: 'Airbus H125 + HR Simyard Options Pack', category: 'heli',
    cruiseKt: 120, enduranceMin: 180,
    equipment: { hoist: 'emulated', bucket: 'mmh', hook: true, searchlight: true, irCamera: true, scooper: false },
  },
  {
    id: 'h125std', name: 'Airbus H125 (default, no options pack)', category: 'heli',
    cruiseKt: 120, enduranceMin: 180,
    equipment: { hoist: 'emulated', bucket: 'none', hook: true, searchlight: false, irCamera: false, scooper: false },
  },
  {
    id: 'ec135', name: 'EC135', category: 'heli',
    cruiseKt: 125, enduranceMin: 150,
    equipment: { hoist: 'emulated', bucket: 'none', hook: false, searchlight: true, irCamera: false, scooper: false },
  },
  {
    id: 'fixedwing', name: 'Fixed-wing (generic)', category: 'plane',
    cruiseKt: 150, enduranceMin: 300,
    equipment: { hoist: 'none', bucket: 'none', hook: false, searchlight: false, irCamera: false, scooper: false },
  },
  {
    id: 'scooper', name: 'Water bomber (Superscooper type)', category: 'plane',
    cruiseKt: 180, enduranceMin: 240,
    equipment: { hoist: 'none', bucket: 'none', hook: false, searchlight: false, irCamera: false, scooper: true },
  },
];

export const DIFFICULTY = {
  easy:   { label: 'Easy',   spawnRadiusM: [0, 0],       showDirection: true,  flare: true,  timeFactor: null, fires: [1, 2], lz: 'open',     hint: 'coords',      nightChance: 0,    searchRadiusM: 1000 },
  normal: { label: 'Normal', spawnRadiusM: [300, 300],   showDirection: false, flare: true,  timeFactor: 1.6,  fires: [3, 3], lz: 'open',     hint: 'coords',      nightChance: 0,    searchRadiusM: 2000 },
  hard:   { label: 'Hard',   spawnRadiusM: [1000, 2000], showDirection: false, flare: true,  timeFactor: 1.3,  fires: [4, 5], lz: 'confined', hint: 'description', nightChance: 0.3,  searchRadiusM: 3500 },
  expert: { label: 'Expert', spawnRadiusM: [3000, 5000], showDirection: false, flare: false, timeFactor: 1.15, fires: [6, 8], lz: 'mountain', hint: 'description', nightChance: 0.4,  searchRadiusM: 5000 },
};

export const LZ_TEXT = {
  open: 'Open, flat landing areas (fields, helipads).',
  confined: 'Confined areas and sloped terrain – expect obstacles and a tight approach.',
  mountain: 'High-altitude, confined or sloped landing sites – check power margin before committing.',
};

// Mission types. `needs` lists equipment that must be at least emulated.
export const MISSION_TYPES = {
  sar_hoist: { label: 'SAR – Hoist rescue', categories: ['heli'], needs: ['hoist'], equip: 'hoist' },
  sar_land:  { label: 'SAR – Landable (hiker)', categories: ['heli'], needs: [], equip: null },
  hems:      { label: 'HEMS – Accident → hospital', categories: ['heli'], needs: [], equip: null },
  fire:      { label: 'Firefighting', categories: ['heli', 'plane'], needs: ['firefighting'], equip: 'bucket' },
  recon:     { label: 'Reconnaissance / search', categories: ['heli', 'plane'], needs: [], equip: 'irCamera' },
  sling:     { label: 'Sling load', categories: ['heli'], needs: ['hook'], equip: 'hook' },
  cargo:     { label: 'Cargo / transport flight', categories: ['plane'], needs: [], equip: null },
};

export const EQUIPMENT_OPTIONS = [
  { id: 'any', label: 'No special equipment required' },
  { id: 'hoist', label: 'Hoist' },
  { id: 'bucket', label: 'Bucket / water drop' },
  { id: 'hook', label: 'Cargo hook (sling)' },
  { id: 'searchlight', label: 'Searchlight (night ops)' },
  { id: 'irCamera', label: 'IR / surveillance camera' },
];

export const WEATHER = [
  { id: 'live', label: 'Live weather' },
  { id: 'random', label: 'Random (surprise me)' },
  { id: 'clear', label: 'Clear skies' },
  { id: 'fewclouds', label: 'Few clouds' },
  { id: 'overcast_low', label: 'Low overcast' },
  { id: 'windy', label: 'Strong wind / gusts' },
  { id: 'rain', label: 'Rain showers' },
  { id: 'snow', label: 'Snow' },
  { id: 'fog', label: 'Patchy fog' },
];

export const TIME_OF_DAY = [
  { id: 'auto', label: 'Auto (by difficulty)' },
  { id: 'live', label: 'Live (sim time)' },
  { id: 'morning', label: 'Morning' },
  { id: 'noon', label: 'Midday' },
  { id: 'dusk', label: 'Dusk' },
  { id: 'night', label: 'Night' },
];

export const START_STATES = [
  { id: 'cold', label: 'Cold & dark' },
  { id: 'running', label: 'Engines running' },
];

// Fixed time allowances (minutes) for non-cruise work.
export const ALLOWANCE = {
  takeoffLanding: 3,   // per landing incl. approach
  hoist: 8,
  hoistSearchPerKm: 1.5, // extra search time per km of spawn radius
  landScene: 6,
  hospital: 5,
  slingHookup: 5,
  slingDrop: 4,
  fireCycle: 3,        // fill + drop, excluding travel water<->fire
  reconPerTarget: 4,
  cargoGround: 10,
};

export const INSTALL_PATH_STORE = String.raw`%localappdata%\Packages\Microsoft.Limitless_8wekyb3d8bbwe\LocalState\WASM\MSFS2024\miltechsimulations-missionhub\work\SavedScenarioFiles`;
