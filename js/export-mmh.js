// Miltech Mission Hub mission file (.json) export.
// Object structure mirrors real Mission Hub files (see samples/): every object has an
// instanceGuid; links are stored on both ends (outputMap on the sender, inputMap on the
// receiver) and share one connectionGuid.
import { fmtLatLon, destination, distNm } from './geo.js';

// 'ok' = objects verified against real Mission Hub files (samples/).
// 'experimental' = objects built from the official Miltech docs, not yet seen in a sample.
export const EXPORT_SUPPORT = {
  hems: 'ok', sar_hoist: 'ok', sar_land: 'ok', cargo: 'ok', recon: 'experimental',
  fire: 'experimental', sling: 'pending',
};

const uuid = () => crypto.randomUUID();

class Builder {
  constructor() { this.objects = []; this.group = 0; }
  add(definitionName, objectName, p, attributeMap) {
    const o = {
      objectName, latitude: round(p.lat), longitude: round(p.lon), definitionName,
      instanceGuid: uuid(), groupIndex: this.group, attributeMap, inputMap: {}, outputMap: {},
    };
    this.objects.push(o);
    return o;
  }
  link(src, event, dst, action) {
    const g = uuid();
    (src.outputMap[event] ||= []).push({ objectGuid: dst.instanceGuid, nodeName: action, connectionGuid: g });
    (dst.inputMap[action] ||= []).push({ objectGuid: src.instanceGuid, nodeName: event, connectionGuid: g });
  }
  objective(title, p, showDirection = true, activeOnStart = false) {
    return this.add('Objective', `Objective - ${title}`, p, {
      'Active On Start': activeOnStart, 'Objective Title': title, 'Objective Icon': 'Objective', 'Show Direction': showDirection,
    });
  }
  landing(name, p, radiusM) {
    return this.add('Landing Trigger', `Landing Trigger - ${name}`, p, { 'Active On Start': false, 'Fire Once': true, Radius: Math.round(radiusM) });
  }
  timer(name, p, seconds, title, show = true) {
    return this.add('Timer Trigger', `Timer Trigger - ${name}`, p, { 'Active On Start': false, 'Trigger Time': Math.round(seconds), 'Show On Screen': show, 'Timer Title': title });
  }
  dialog(name, p, text) {
    return this.add('Custom Dialog', `Custom Dialog - ${name}`, p, { 'Dialog Text': text, 'Dialog Sound File': '' });
  }
  vehicle(name, p, title, orientation) {
    return this.add('Custom SimObject', name, p, {
      'Active On Start': false, 'SimObject Title': title, 'Is Aircraft': false, 'On Ground': true, Speed: 0, Altitude: 0,
      'SimObject Category': 'Ground Vehicles', Orientation: orientation,
    });
  }
}

const round = (v) => Math.round(v * 1e6) / 1e6;

// Ground vehicle titles taken from a working Mission Hub file.
const ACCIDENT_VEHICLES = ['Microsoft_Car_EUR_04_White', 'Microsoft_Van_EUR', 'Truck Utility Europe Medic Box', 'Microsoft_Car_EUR_03_Blue'];

const DIFF_FILE = { easy: 'Easy', normal: 'Normal', hard: 'Hard', expert: 'Hard' };
const HOURS = { morning: 9, noon: 12, dusk: null, night: 22 };

function duskHour(lat, date) {
  const m = date.getMonth() + 1;
  const summer = lat >= 0 ? m >= 4 && m <= 9 : m <= 3 || m >= 10;
  return summer ? 20 : 16;
}

export function canExport(m) {
  if (m.type === 'fire' && m.tasks.some((t) => t.mode === 'emulated')) return false; // needs a Mission Hub-compatible bucket
  return EXPORT_SUPPORT[m.type] === 'ok' || EXPORT_SUPPORT[m.type] === 'experimental';
}

export function buildMissionHubJson(m) {
  const b = new Builder();
  const byId = Object.fromEntries(m.points.map((p) => [p.id, p]));
  const base = byId.base;
  const showDir = m.hint !== 'description';

  // --- start: spawn, take-off objective, take-off trigger, briefing dialog
  // Spawn on a parking spot/helipad found in OSM – the aerodrome reference point is often the runway.
  const spawnAt = m.spawn ? { lat: m.spawn.lat, lon: m.spawn.lon } : base;
  // Landing back at base counts anywhere on the airfield, not only at the reference point.
  const baseRadiusM = Math.round(Math.min(2500, Math.max(1000, m.spawn ? distNm(base, m.spawn) * 1852 + 500 : 1000)) / 50) * 50;
  b.add('Spawn', 'Spawn', spawnAt, {
    'Spawn Type': 'Shutdown', Orientation: 0, Altitude: null, 'On Ground': true, Speed: 0,
    'Aircraft Title 2020': '', 'Aircraft Title 2024': '', 'Aircraft Livery 2024': '',
  });
  b.group = 1;
  const takeoffObj = b.objective('Take off', spawnAt, true, true);
  const takeoffTrig = b.add('Takeoff Trigger', 'Takeoff Trigger - Base', spawnAt, { 'Active On Start': true, 'Fire Once': true, Radius: 3000 });
  b.link(takeoffTrig, 'Takeoff', takeoffObj, 'Successful');
  const brief = b.dialog('Mission Briefing', base, `${m.briefing.callsign}: ${m.briefing.situation}`);
  b.link(takeoffObj, 'Activated', brief, 'Play Dialog');
  if (m.timeLimitMin) {
    // Countdown from lift-off; when it runs out the mission fails (End Mission → "Mission Failed").
    const limit = b.timer('Time Limit', base, m.timeLimitMin * 60, `Time limit (${m.timeLimitMin} min)`);
    b.link(takeoffObj, 'Successful', limit, 'Activate');
    const fail = b.add('End Mission', 'End Mission - Time is up', base, { 'End Mission Message': `Time is up – the ${m.timeLimitMin} min limit has expired.` });
    b.link(limit, 'Time elapsed', fail, 'Mission Failed');
  }

  let prev = takeoffObj;
  const stage = () => { b.group += 1; };

  // helper: "land at point and wait N s" stage
  const landStage = (title, p, radiusM, waitS, timerTitle, show = true) => {
    stage();
    const obj = b.objective(title, p, show);
    const trig = b.landing(title, p, radiusM);
    b.link(prev, 'Successful', obj, 'Activate');
    b.link(prev, 'Successful', trig, 'Activate');
    b.link(obj, 'Activated', trig, 'Activate');
    if (waitS) {
      const t = b.timer(`${title} (${waitS} s)`, p, waitS, timerTitle || `${title} (${waitS} s)`);
      b.link(trig, 'Landing', t, 'Activate');
      b.link(t, 'Time elapsed', obj, 'Successful');
    } else {
      b.link(trig, 'Landing', obj, 'Successful');
    }
    prev = obj;
    return obj;
  };

  const addVehicles = (obj, p, n) => {
    const brg = Math.random() * 360;
    for (let i = 0; i < n; i++) {
      const vp = destination(p, brg, (i - n / 2) * 0.006); // ~11 m apart along the road
      const v = b.vehicle(`Scene Vehicle #${i + 1}`, vp, ACCIDENT_VEHICLES[i % ACCIDENT_VEHICLES.length], Math.round(brg + (i % 2 ? 15 : -10)));
      b.link(obj, 'Activated', v, 'Activate');
    }
  };

  for (const t of m.tasks) {
    const p = byId[t.at];
    if (t.kind === 'land' && t.at === 'scene') {
      const obj = landStage('Land at the accident site', p, 300, 120, 'Patient treatment', showDir);
      addVehicles(obj, p, 3);
    } else if (t.kind === 'land') {
      const isHosp = p.role === 'hospital';
      landStage(isHosp ? 'Drop-off at Hospital' : 'Patient handover at base', p, isHosp ? 600 : baseRadiusM, 90, isHosp ? 'Drop-off at Hospital (90 s)' : 'Handover (90 s)');
    } else if (t.kind === 'hoist' || t.kind === 'sar_land') {
      // Search and Rescue object spawns the casualty (hiker, skier, boat, car) at `victim`;
      // the objective marker sits on the briefed search area. Done by hoisting
      // (Hoist completed) or by landing near the casualty and waiting.
      stage();
      const v = t.victim || p;
      const hoist = t.kind === 'hoist';
      const scene = hoist ? t.scene : 'Hiker Rescue';
      const alt = hoist ? t.landAlternative : { radiusM: 250, waitS: 90 };
      const obj = b.objective(hoist ? 'Rescue (Hoist or Land)' : 'Land next to the hiker (no hoist)', p, showDir);
      const sar = b.add('Search and Rescue', hoist ? 'Rescue' : 'Rescue - Injured hiker', v, {
        'Rescue Scene': `Hoist: ${scene}`, 'Spawn Radius': hoist ? Math.max(1, Math.round(t.spawnRadiusM || 0)) : 1, // landable hiker: exactly at `victim`
        'Show Direction': t.showDirection, 'Show Flare': t.flare, 'Active On Start': false,
      });
      const trig = b.landing(hoist ? 'Rescue Site' : 'Hiker', v, alt.radiusM);
      const timer = b.timer(`Land & Wait (${alt.waitS} s)`, v, alt.waitS, hoist ? 'Rescue Landing Wait' : 'Patient loading');
      b.link(prev, 'Successful', obj, 'Activate');
      b.link(prev, 'Successful', trig, 'Activate');
      b.link(obj, 'Activated', sar, 'Activate');
      b.link(obj, 'Activated', trig, 'Activate');
      if (hoist) {
        b.link(sar, 'Hoist completed', obj, 'Successful');
        b.link(sar, 'Hoist completed', trig, 'Deactivate');
      }
      b.link(trig, 'Landing', timer, 'Activate');
      // Remove the Search and Rescue object (and its own hover/hoist prompt): on landing for
      // hoist missions, after the loading wait for the landable hiker (stays visible meanwhile).
      if (hoist) b.link(trig, 'Landing', sar, 'Deactivate');
      else b.link(timer, 'Time elapsed', sar, 'Deactivate');
      b.link(timer, 'Time elapsed', obj, 'Successful');
      if (scene === 'Roadside Accident') addVehicles(obj, v, 3);
      prev = obj;
    } else if (t.kind === 'overflight') {
      stage();
      const obj = b.objective(`Overfly: ${p.name}`, p, showDir);
      const trig = b.add('Circle Trigger', `Circle Trigger - ${p.name}`, p, { 'Active On Start': false, 'Fire Once': true, Radius: Math.round(t.radiusM) });
      b.link(prev, 'Successful', obj, 'Activate');
      b.link(obj, 'Activated', trig, 'Activate');
      b.link(trig, 'On Enter', obj, 'Successful');
      prev = obj;
    } else if (t.kind === 'firefight') {
      if (t.mode === 'emulated') throw new Error('Firefighting export needs a Mission Hub-compatible bucket or scooper.');
      stage();
      const water = byId[t.water];
      const obj = b.objective(`Extinguish ${t.fires} fire${t.fires > 1 ? 's' : ''}`, p, showDir);
      const ff = b.add('Firefighting', 'Firefighting - Fire area', p, {
        'Active On Start': false, 'Amount of Fires': t.fires, 'Spawn Radius': Math.round(t.spawnRadiusM),
      });
      const tip = b.dialog('Water source', p, `Nearest water: ${water.name} (${fmtLatLon(water)}).`);
      b.link(prev, 'Successful', obj, 'Activate');
      b.link(obj, 'Activated', ff, 'Activate');
      b.link(obj, 'Activated', tip, 'Play Dialog');
      b.link(ff, 'Fires extinguished', obj, 'Successful');
      prev = obj;
    } else if (t.kind === 'land_final') {
      landStage(t.at === 'base' ? 'Return to Base' : `Land at ${p.name}`, p, t.at === 'base' ? Math.max(baseRadiusM, t.radiusM) : Math.max(300, t.radiusM), 0);
    } else {
      throw new Error(`Mission Hub export for "${t.kind}" is not available yet.`);
    }
  }
  const end = b.add('End Mission', 'End Mission - Mission Successful', byId[m.route[m.route.length - 1]], { 'End Mission Message': `Mission complete. Well done, ${m.briefing.callsign}.` });
  b.link(prev, 'Successful', end, 'Mission Successful');

  // --- settings
  const now = new Date();
  let liveTime = m.timeOfDay === 'live';
  let hours = HOURS[m.timeOfDay];
  if (m.timeOfDay === 'dusk') hours = duskHour(base.lat, now);
  if (hours == null) liveTime = true;
  const routeIds = {};
  const wpId = (p) => {
    if (routeIds[p.id]) return routeIds[p.id];
    let id = (p.icao || p.name || p.role).toUpperCase().normalize('NFD').replace(/[^A-Z0-9]/g, '').slice(0, 20) || p.role.toUpperCase();
    while (Object.values(routeIds).includes(id)) id += 'X';
    return (routeIds[p.id] = id);
  };
  const briefingText = `${m.briefing.situation}\n\nTasks:\n${m.briefing.tasks.map((t, i) => `${i + 1}. ${t}`).join('\n')}\n\n` +
    `Scene: ${m.hint === 'coords' && m.sceneHint ? fmtLatLon(byId[m.route[1]]) + ' – ' : ''}${m.sceneHint || ''}` +
    (m.weather !== 'live' ? `\nRecommended weather: set "${m.weather}" in the sim (file uses live weather).` : '');

  return {
    ScenarioMetadata: {
      scenarioGUID: uuid(), version: '1.0.0', definitions: { MissionHubBase: '1.0.3' }, createdAt: now.toISOString(),
    },
    ScenarioSettings: [
      { definitionName: 'Scenario Details', attributeMap: {
        Title: m.briefing.title, Description: m.briefing.situation.slice(0, 240), Author: 'Mission Generator',
        'Mission Type': 'automated', 'Allowed Aircraft Type': 'All' } },
      { definitionName: 'Briefing', attributeMap: {
        Difficulty: DIFF_FILE[m.difficulty], 'Estimated Duration': m.estMinutes, 'Briefing Text': briefingText } },
      { definitionName: 'Date and Time', attributeMap: {
        'Live Date and Time': liveTime, Year: now.getFullYear(), Month: now.getMonth() + 1, Day: now.getDate(),
        Hours: liveTime ? now.getHours() : hours, Minutes: 0 } },
      { definitionName: 'Environment', attributeMap: {
        'Weather Preset': 'Live Weather', Multiplayer: true, 'Online traffic': false, 'AI traffic': false,
        'Airport traffic': true, 'Road traffic': true, 'Boat traffic': true } },
      { definitionName: 'Advanced', attributeMap: {
        'Additional Script File': '', 'Assistance Preset': 'Keep Current', 'Custom Weather Preset': '',
        'Dialog Package Name': `mmg-${m.seed.toLowerCase()}` } },
    ],
    ScenarioObjects: b.objects,
    ScenarioRoutes: [{ 'route-1': m.route.map((id) => {
      const p = byId[id];
      return { nameID: wpId(p), latitude: round(p.lat), longitude: round(p.lon), type: 'U', altitude: 0 };
    }) }],
  };
}

export function installNote(m, jsonName) {
  return `Mission: ${m.briefing.title}
Seed: ${m.seed}

1. Press Win+R, paste this path and press Enter:
%localappdata%\\Packages\\Microsoft.Limitless_8wekyb3d8bbwe\\LocalState\\WASM\\MSFS2024\\miltechsimulations-missionhub\\work\\SavedScenarioFiles

2. Copy ${jsonName} into that folder.
3. In MSFS 2024: start a free flight with your aircraft at ${m.base.name}${m.base.icao ? ' (' + m.base.icao + ')' : ''},
   open Mission Hub from the toolbar -> My Missions -> pick the mission.
4. Optional: load the .pln in the World Map; print or open the kneeboard.

Generated by Mission Generator for Miltech Mission Hub. For simulation use only.
`;
}
