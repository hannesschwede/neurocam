# NeuroCAM 2.0 — CAM, nachvollziehbar.

Ein vollständig lokal im Browser laufendes, deterministisches **3-Achs / 2.5D CAM-Labor** (TypeScript, React 19, Vite, Three.js / React Three Fiber). Kein Backend, keine Telemetrie, keine Blackbox-KI.

## Features
- **STL-Analyse & Slicer:** Binäre & ASCII-STL (bis 10 MiB / 100.000 Dreiecke), exakte Halbkanten-Manifold-Prüfung, orientiertes Tetraedervolumen, baryzentrische STL-Eintauchprobe und exakte Z-Ebenen-Schnittkonturen (`sliceStlAtZ`).
- **6 verkettbare 2.5D-Operationen mit Multi-Tool-Queue:** Planfräsen (Zickzack/Einweg), Rechtecktasche (Z-Rampe + Schlichtaufmaß), Trochoidales Nutfräsen, Außenkontur (`G2`/`G3`-Eckenbögen, Gleich-/Gegenlauf), STL-Schichten (Waterline) und 4-Ecken-Peck-Bohrbild — mit frei sortierbarer Reihenfolge und eigenem Werkzeug pro Operation.
- **3D-Höhenfeld-Abtrag & Soll/Ist-Verify-Heatmap:** Live 2.5D-Z-Map-Abtragssimulation inkl. Soll/Ist-Farbvergleich gegen das STL-Zielmodell (Grün = Sollmaß, Blau = Restmaterial, Rot = Überfräsung).
- **Schraubstock- & Werkzeughalter-Kollisionsprüfung:** Geometrische Prüfung von Werkzeug & Halter gegen Spannbacken, Auskraglänge und Schneidenlänge.
- **3D-Querschnitt & Messwerkzeug:** Live X-Clipping-Plane sowie 2-Punkt-3D-Abstandsmessung (`L, ΔX, ΔY, ΔZ`).
- **Multi-Dialekt-Postprozessor & strenger NC-Parser:** `Fanuc/Haas`, `LinuxCNC` und `GRBL 1.1` mit echten Werkzeugwechsel-Blöcken, strengem `G0/G1/G2/G3`-Parser, Projekt-JSON Export/Import und Werkstatt-Einrichteblatt (`.md`).

## Entwicklung & Tests
```bash
npm install
npm run dev        # Entwicklungsserver
npm run typecheck  # TypeScript Strict Check
npm test           # Vitest Domänen- & Invarianten-Tests
npm run build      # Produktionsbuild
```
