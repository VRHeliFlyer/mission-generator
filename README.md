# Mission Generator for Miltech Mission Hub (MSFS 2024)

A browser-based generator for helicopter-first missions (SAR hoist, landable SAR, HEMS, firefighting, recon, sling load, fixed-wing cargo) for the Miltech Mission Hub add-on in Microsoft Flight Simulator 2024.

- Pick a base by ICAO code, region or map click, set length (minutes or NM), difficulty and required equipment – or hit **I'm feeling lucky**.
- Missions use real places from OpenStreetMap (roads, hospitals with helipads, lakes, forests, huts) and terrain elevation from Open-Meteo.
- Review on a map (topo / OSM / satellite) with briefing, route, elevation profile and history.
- Download the Mission Hub mission `.json` (or a ZIP with .json, .pln, kneeboard and install note). HEMS, hoist SAR, landable SAR and cargo are verified against real Mission Hub files; recon and firefighting are built from the Miltech docs; sling load is pending.

No build step, no server: static HTML + ES modules, hosted on GitHub Pages.

## Install a mission (MSFS 2024, Microsoft Store)

Copy the mission `.json` into:

```
%localappdata%\Packages\Microsoft.Limitless_8wekyb3d8bbwe\LocalState\WASM\MSFS2024\miltechsimulations-missionhub\work\SavedScenarioFiles
```

Then open Mission Hub in the sim → **My Missions**.

For simulation use only. Map data © OpenStreetMap contributors.
