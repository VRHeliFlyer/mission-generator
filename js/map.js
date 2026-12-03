// Leaflet map with OSM / topo / satellite layers and mission drawing.
/* global L */

const ICONS = { base: '🏠', scene: '✚', hospital: 'H', water: '💧', fire: '🔥', area: '🔍', target: '◎', pickup: '📦', drop: '⬇', dest: '✈', spawn: 'P' };
const AREA_COLORS = { search: '#a855f7', fire: '#f97316' };

export function createMap(el, onClick) {
  const osm = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19, attribution: '© OpenStreetMap contributors',
  });
  const topo = L.tileLayer('https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png', {
    maxZoom: 17, attribution: 'Map data © OpenStreetMap contributors, SRTM | Style © OpenTopoMap (CC-BY-SA)',
  });
  const sat = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
    maxZoom: 19, attribution: 'Imagery © Esri, Maxar, Earthstar Geographics',
  });
  const map = L.map(el, { layers: [topo], zoomControl: true }).setView([47.5, 10.5], 7);
  L.control.layers({ 'Topographic': topo, 'OpenStreetMap': osm, 'Satellite': sat }, {}, { position: 'topright' }).addTo(map);
  L.control.scale({ imperial: true, metric: true }).addTo(map);
  const missionLayer = L.layerGroup().addTo(map);
  const baseLayer = L.layerGroup().addTo(map);
  map.on('click', (e) => onClick && onClick({ lat: e.latlng.lat, lon: e.latlng.lng }));

  return {
    map,
    showBase(base) {
      baseLayer.clearLayers();
      if (!base) return;
      L.marker([base.lat, base.lon], { icon: icon('base') })
        .bindTooltip(`Base: ${base.name}${base.icao ? ' (' + base.icao + ')' : ''}`)
        .addTo(baseLayer);
      if (!missionLayer.getLayers().length) map.setView([base.lat, base.lon], 10);
    },
    showMission(m) {
      missionLayer.clearLayers();
      baseLayer.clearLayers();
      const byId = Object.fromEntries(m.points.map((p) => [p.id, p]));
      for (const a of m.areas) {
        const c = byId[a.at];
        L.circle([c.lat, c.lon], { radius: a.radiusM, color: AREA_COLORS[a.role] || '#a855f7', weight: 2, dashArray: '6 6', fillOpacity: 0.12 })
          .bindTooltip(a.label).addTo(missionLayer);
      }
      const latlngs = m.route.map((id) => [byId[id].lat, byId[id].lon]);
      L.polyline(latlngs, { color: '#111', weight: 6, opacity: 0.5 }).addTo(missionLayer);
      L.polyline(latlngs, { color: '#fbbf24', weight: 3 }).addTo(missionLayer);
      // leg labels
      m.legs.forEach((l, i) => {
        const a = byId[l.from], b = byId[l.to];
        if (l.nm < 0.3) return;
        L.marker([(a.lat + b.lat) / 2, (a.lon + b.lon) / 2], {
          icon: L.divIcon({ className: '', html: `<div style="background:#111d;color:#fbbf24;padding:2px 6px;border-radius:4px;font-size:11px;white-space:nowrap">${i + 1} · ${Math.round(l.brg)}° · ${l.nm.toFixed(1)} NM</div>`, iconSize: null }),
          interactive: false,
        }).addTo(missionLayer);
      });
      for (const p of m.points) {
        const tip = `<b>${p.name}</b><br>${p.role}${p.elevFt != null ? ` · ${p.elevFt.toLocaleString('en')} ft` : ''}${p.desc ? '<br>' + p.desc : ''}`;
        L.marker([p.lat, p.lon], { icon: icon(p.role) }).bindTooltip(tip).addTo(missionLayer);
      }
      if (m.spawn) {
        L.marker([m.spawn.lat, m.spawn.lon], { icon: icon('spawn') })
          .bindTooltip(`<b>Mission start</b><br>${m.spawn.label}`).addTo(missionLayer);
      }
      map.fitBounds(L.latLngBounds(latlngs).pad(0.15));
    },
    clear() { missionLayer.clearLayers(); },
    invalidate() { map.invalidateSize(); },
  };
}

function icon(role) {
  return L.divIcon({ className: '', html: `<div class="mk mk-${role}">${ICONS[role] || '•'}</div>`, iconSize: [28, 28], iconAnchor: [14, 14] });
}
