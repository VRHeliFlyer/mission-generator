// MSFS flight plan (.pln) export of the mission route.
import { plnPos } from './geo.js';

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function wpId(p, used) {
  let id = (p.icao || p.name || p.role).toUpperCase().normalize('NFD').replace(/[^A-Z0-9]/g, '').slice(0, 8) || p.role.toUpperCase();
  let base = id, n = 2;
  while (used.has(id)) id = base.slice(0, 7) + n++;
  used.add(id);
  return id;
}

export function buildPln(m) {
  const byId = Object.fromEntries(m.points.map((p) => [p.id, p]));
  const cruiseAgl = m.category === 'plane' ? 2500 : 1000;
  const cruisingAlt = Math.ceil((m.maxTerrainFt + cruiseAgl) / 500) * 500;
  const used = new Set();
  const seq = m.route.map((id, i) => ({ p: byId[id], i }));
  // one ID per point; repeated visits (e.g. base) reuse it
  const idFor = {};
  for (const { p } of seq) if (!idFor[p.id]) idFor[p.id] = wpId(p, used);
  const alt = (p, i) => (i === 0 || i === seq.length - 1 || p.role === 'hospital') ? (p.elevFt || 0) : Math.max(p.elevFt || 0, 0) + (m.category === 'plane' ? 1500 : 500);
  const dep = seq[0].p, dest = seq[seq.length - 1].p;
  const wps = seq.map(({ p }, i) => {
    const isApt = p.icao && (i === 0 || i === seq.length - 1);
    return `        <ATCWaypoint id="${idFor[p.id]}">
            <ATCWaypointType>${isApt ? 'Airport' : 'User'}</ATCWaypointType>
            <WorldPosition>${plnPos(p, alt(p, i))}</WorldPosition>${isApt ? `
            <ICAO>
                <ICAOIdent>${p.icao}</ICAOIdent>
            </ICAO>` : ''}
        </ATCWaypoint>`;
  }).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<SimBase.Document Type="AceXML" version="1,0">
    <Descr>AceXML Document</Descr>
    <FlightPlan.FlightPlan>
        <Title>${esc(m.briefing.title)}</Title>
        <FPType>VFR</FPType>
        <RouteType>Direct</RouteType>
        <CruisingAlt>${cruisingAlt}</CruisingAlt>
        <DepartureID>${idFor[dep.id]}</DepartureID>
        <DepartureLLA>${plnPos(dep, dep.elevFt || 0)}</DepartureLLA>
        <DestinationID>${idFor[dest.id]}</DestinationID>
        <DestinationLLA>${plnPos(dest, dest.elevFt || 0)}</DestinationLLA>
        <Descr>${esc(m.briefing.title)} (Mission Generator, seed ${m.seed})</Descr>
        <DepartureName>${esc(dep.name)}</DepartureName>
        <DestinationName>${esc(dest.name)}</DestinationName>
        <AppVersion>
            <AppVersionMajor>11</AppVersionMajor>
            <AppVersionBuild>282174</AppVersionBuild>
        </AppVersion>
${wps}
    </FlightPlan.FlightPlan>
</SimBase.Document>
`;
}

export function fileSlug(m) {
  return m.briefing.title.normalize('NFD').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 50) + `_${m.seed}`;
}
