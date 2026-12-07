# Screens

Hash-routed single page. The top bar has Live · Projects · Search · Compare · Calc · More, plus a units chip that cycles ft-in → dec ft → in → m → cm → mm. Heavy modules (sketch, photos, report, xlsx) are loaded with `import()` only when needed. `js/ble.js` is loaded with the app so Scan & connect can call `requestDevice()` inside the tap. All of them are precached for offline use.

| Route | Screen | Status |
|---|---|---|
| `#/live` | **Live**: connect the S50, large latest reading, recent list saved on the device, save a row into a project. The connection is the same one the Bluetooth lab and room capture use. Measure a room starts a guided capture | ✅ |
| `#/capture` | **Measure a room**: one large prompt per step, progress list, redo / skip / back, rectangle area and squareness, save into a project | ✅ |
| `#/` | **Projects**: favorites first, quick-add, archived toggle, new project from a template, banner when the last backup is >7 days old | ✅ |
| `#/p/:id` | **Project** with tabs: *Readings* (list + filters), *Plan* (→ editor), *Photos & voice*, *Form* (job form), *Calcs* (saved results). The ⋯ menu has CSV, XLSX, standard/detailed report, plan, share file, rename, archive, delete | ✅ |
| dialog | **Add/Edit measurement**: parses length, area, volume, angle and pitch; mode `pitch` switches kind to slope; photos and voice notes on saved readings | ✅ |
| overlay | **Photo annotator**: dimension (two taps, type / saved reading / next S50 shot), arrow, line, box, text, pinned reading. Pinch to zoom. Share a flattened PNG. The original photo is unchanged | ✅ |
| `#/plan/:id` | **Plan editor** (SVG): floors, rooms (draw by taps or start from a rectangle), snap 45°/10 cm, select a wall → assign reading or typed length, label, openings; diagonal checks; area, perimeter, wall gross/net, volume, closure gap, squareness; export SVG/PNG/DXF 2D/DXF 3D/points CSV | ✅ |
| `#/search` | **Search all** | ✅ |
| `#/compare` | **Compare**: labels used more than once → table across projects and dates with Δ vs previous and Δ vs first, plus range and spread | ✅ |
| `#/calc` | **Calculators**: roof pitch/rafter, earthworks (grid or average depth, swell), area, volume, Pythagorean, squareness, slope, flooring, drywall, posts, cut list; "Save to project" | ✅ |
| `#/report/:id[/detailed]` | **Report**: standard (summary, form, dual-unit readings, plans, calcs) or detailed (+ wall/opening tables, annotated photos, voice note list, change history) → Print / Save PDF | ✅ |
| `#/settings` | **More**: theme, units, precision, backup (with media)/restore, last backup date, audit, compare, Bluetooth. If Web Bluetooth is missing, the reason and what to use instead are shown here | ✅ |
| `#/ble` | **Bluetooth lab**: Find my S50 (service and name filters) or Show all devices. Full explanation when `navigator.bluetooth` is missing or the page is not a secure context | 🧪 |
| `#/audit` | **Audit trail** | ✅ |
