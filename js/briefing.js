// Briefing texts: callsign, title, situation, task list, notes.
import { LZ_TEXT, WEATHER, TIME_OF_DAY, START_STATES } from './data.js';
import { fmtLatLon } from './geo.js';

const CALLSIGNS = {
  hems: ['Christoph', 'Medic', 'Air Ambulance', 'Life Flight'],
  sar_hoist: ['Rescue', 'Rescue', 'Air Rescue', 'Mountain Rescue'],
  sar_land: ['Rescue', 'Air Rescue', 'Mountain Rescue'],
  fire: ['Firebird', 'Helitack', 'Tanker'],
  recon: ['Eagle', 'Watchdog', 'Recon'],
  sling: ['Lifter', 'Hook', 'Heavy Lift'],
  cargo: ['Cargo', 'Freight', 'Courier'],
};

const TITLES = {
  hems: (m, s) => `HEMS: ${cap(s.incident)}`,
  sar_hoist: (m, s) => `Hoist Rescue: ${s.sceneName}`,
  sar_land: (m, s) => `Mountain Rescue: Injured Hiker`,
  fire: (m, s) => `${s.plane ? 'Aerial' : 'Helicopter'} Firefighting${s.forestName ? ' – ' + s.forestName : ''}`,
  recon: (m, s) => `Recon: ${s.what.split(' – ')[0]}`,
  sling: (m, s) => `Sling Load: ${s.what}`,
  cargo: (m, s) => `Cargo Run to ${s.destIcao}`,
};

const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1);
const label = (list, id) => list.find((x) => x.id === id)?.label || id;

function situation(m, s) {
  const where = m.hint === 'coords' ? `at ${fmtLatLon(m.points.find((p) => ['scene', 'fire', 'area', 'drop', 'dest'].includes(p.role)))}` : `roughly ${m.sceneHint}`;
  switch (m.type) {
    case 'hems':
      return `Dispatch reports a ${s.incident}${s.roadName ? ` on ${s.roadName}` : ''} ${where}. One patient is critical and needs rapid transport. ` +
        (s.hospital ? `${s.hospital.name} has accepted the patient.` : 'No hospital is in range – an ambulance will meet you at base.');
    case 'sar_hoist':
      return `Emergency call: ${s.victim} ${where}. Ground teams cannot reach the casualty. ` +
        (s.emulated ? 'Your aircraft has no Mission Hub-compatible hoist, so land as close as safely possible and wait for the ground team to bring the casualty aboard.' : 'Hoist the casualty aboard.') +
        (s.hospital ? ` Then fly to ${s.hospital.name}.` : ' Then return to base.');
    case 'sar_land':
      return `A hiker${s.trail ? ` on the ${s.trail}` : ''} reports ${s.injury} and cannot walk out. Last known position ${where}. Find them, land within 250 m and wait 90 s while the crew walks them aboard – no hoist or hover needed (ignore Mission Hub's hoist prompt). Then bring them to ` +
        (s.hospital ? `${s.hospital.name}.` : 'base.');
    case 'fire':
      return `A ${s.fires > 3 ? 'fast-spreading' : 'developing'} wildfire with ${s.fires} active spot fire${s.fires > 1 ? 's' : ''} has been reported ${where}. ` +
        `Water source: ${s.waterName || 'the marked lake'}, ${s.wfNm.toFixed(1)} NM from the fire. ` +
        (s.plane ? 'Scoop on the lake and drop on the fire line.' : s.emulated ? 'Fill the bucket with a low hover over the water and drop with a low pass over each fire.' : 'Fill the Bambi bucket and drop on each fire.');
    case 'recon':
      return `${s.what}. Search area ${where}. ${s.nTargets > 1 ? `Intelligence suggests ${s.nTargets} points of interest.` : 'Locate the point of interest.'} Overfly low enough to confirm, then report back.`;
    case 'sling':
      return `${s.what}${s.dropName ? ` (${s.dropName})` : ''} ${where}. ${s.rotations > 1 ? `${s.rotations} rotations` : 'One rotation'} with a ${s.loadType.toLowerCase()} from the pickup point next to base.`;
    case 'cargo':
      return `Deliver ${s.cargo} to ${s.destName || s.destIcao} (${s.destIcao}). The consignee is waiting – keep it moving.`;
    default:
      return '';
  }
}

export function writeBriefing(m, rng) {
  const s = m.story;
  const callsign = `${rng.pick(CALLSIGNS[m.type])} ${rng.int(1, 99)}`;
  const notes = [];
  notes.push(`Landing zones: ${LZ_TEXT[m.lz]}`);
  if (m.timeLimitMin) notes.push(`Time limit: ${m.timeLimitMin} min, starting at lift-off.`);
  else notes.push('No time limit – take your time.');
  if (m.hint === 'description') notes.push('No exact coordinates – find the scene by the description, terrain and map.');
  if (m.maxTerrainFt) notes.push(`Highest terrain on the route ≈ ${m.maxTerrainFt.toLocaleString('en')} ft – plan altitude and power accordingly.`);
  notes.push(`Fuel: estimated ${m.estMinutes} min + 20 min reserve → at least ${m.fuelMin} min.`);
  if (m.timeOfDay === 'night') notes.push('Night operation – searchlight and NVG-style caution near terrain.');
  const sim = [
    `Weather: ${label(WEATHER, m.weather)}`,
    `Time of day: ${label(TIME_OF_DAY, m.timeOfDay)}`,
    `Start: ${label(START_STATES, m.startState)} at ${m.base.name}${m.base.icao ? ` (${m.base.icao})` : ''}${m.spawn ? ` – ${m.spawn.label}` : ''}`,
    `Aircraft: ${m.profileName}`,
  ];
  return {
    callsign,
    title: TITLES[m.type](m, s),
    situation: situation(m, s),
    tasks: m.tasks.map((t) => t.label),
    notes,
    sim,
  };
}
