# MeasureLedger

Offline-first PWA for job-site measuring with a **Mileseey S50** laser distance meter. The meter can send a reading over Bluetooth, and MeasureLedger keeps the job: projects, units, plans, photos, calculators, and reports. Readings can also be typed, pasted, or imported from CSV with no Bluetooth at all.

The S50 connects over a plain Bluetooth serial service (`FFF0`), not Smart Life. On a browser with Web Bluetooth, the lab subscribes to measurement notifications and can save a decoded reading into a project. iPhone and iPad browsers other than [Bluefy](https://apps.apple.com/us/app/bluefy-web-ble-browser/id1492822055) cannot open that link at all. Details below and in [docs/BLUETOOTH.md](docs/BLUETOOTH.md).

Vanilla JS, no framework, no build step.

## Screenshots

Captured in Chrome 157 on Linux, where `navigator.bluetooth` is undefined. That is the same condition as Safari, Chrome, and Firefox on iPhone and iPad, and as Firefox on desktop. The kitchen job was created in the app and the two values were typed into the measurement dialog.

The projects screen says why the meter cannot connect. Dismiss hides that note for the session. The backup reminder is showing because nothing has been exported yet.

![Projects with the Bluetooth notice](docs/screenshots/bluetooth-banner.png)

![Project list after dismissing the notice](docs/screenshots/projects.png)

Length was entered as `12' 6 1/2"`. Width was entered as `3.82 m` and is shown in the default ft-in display (12' 6 3/8"). Paste / CSV is on the same screen and does not use Bluetooth.

![Project readings](docs/screenshots/project.png)

Roof pitch, `6/12` over a 12 ft run.

![Calculators](docs/screenshots/calculators.png)

The Bluetooth screen when the API is missing. Bluefy on iOS, or Chrome or Edge on Android and desktop, are the way to the lab. This machine's Chrome has no Web Bluetooth API, so the scan button is not shown here.

![Web Bluetooth unavailable](docs/screenshots/bluetooth-unsupported.png)

## Features

**Projects and readings**

- Projects from scratch or from a template (room, exterior wall, deck, vehicle clearance, cabinet, plumbing, fence, laminate). Rename, favorite, archive, delete.
- Measurements: value, kind (length, area, volume, angle, slope), S50 mode, reference edge, room, tags, notes, time, source.
- Parsing: `12' 6 1/2"`, `12.54 ft`, `3.82 m`, `120 sq ft`, `12' x 10'`, `3 cu yd`, `6/12`, `30°`, `50%`.
- Display in ft-in (1/2–1/32"), decimal feet, inches, m, cm, mm.
- Paste or CSV import with a preview. Search and filter. Compare one label across rooms, projects, and time.

**Plans** (`#/plan/:id`)

- SVG sketch from a rectangle, L, U, or T, or a free polygon. Corners start at 90°. Several rooms and floors.
- Import a Polycam 2D floor-plan DXF, or an Apple RoomPlan JSON file, from the Files picker. Walls, doors, and windows become a plan. Furniture is left out. Each wall keeps its scan length. A later S50 shot (or a typed length) is kept beside it, and the laser is used for the plan unless that wall is toggled back. A difference wider than 1% of the scan, or 1 in / 25 mm, is flagged.
- Measure walls one at a time from the S50, or type them. Right-angle rooms fill the last two walls and warn when the outline misses closing by more than 0.5% of the perimeter or 1 in (25 mm).
- Area, perimeter, volume, gross and net wall area. Openings are subtracted.
- Squareness from diagonals. Export SVG, PNG, DXF (2D or extruded), and a points CSV.

**Photos and voice**

- Camera or file photos, downscaled, stored in IndexedDB, attached to a project or a reading.
- Annotator: arrows, lines, boxes, text, and pins that show a saved reading. A dimension is two taps, then a typed length, a saved reading, or the next S50 shot. The line stays a vector on the photo. Share and the report export a flattened PNG; the original file is unchanged.
- Voice notes through MediaRecorder.

**Calculators** — roof pitch and rafter length, earthworks, area, volume, Pythagorean, squareness, slope, flooring, drywall, posts, cut list. A result can be saved onto a project.

**Job forms** — template fields fill from readings with the same label, with manual overrides. Included in reports and the Excel file.

**Export**

- `.xlsx` from a small offline writer (Measurements, Rooms, Walls, Form, Calculations).
- CSV, a shareable project file, and a print report (standard or detailed) with dual units, the plan, annotated photos, the form, and history.
- PDF report, built on the phone: cover with optional name, company, phone, and logo from Settings, a to-scale plan and wall table for each sketched or imported room, flattened photos, and the materials estimate. A saved Grok reply is included only when it was saved with that estimate. Letter by default, A4 in Settings. Share the file, or open it when a download is not available.
- Full JSON backup, including photos and voice notes. A reminder appears after 7 days.

**Live and guided room capture** (`#/live`, `#/capture`)

- Live shows the S50 connection and the latest shot. The Bluetooth lab, Live, and room capture share one connection, so opening Live after connecting still says Connected to S50_…. Measure a room walks a template one step at a time. A rectangle asks for length, width, height, and a diagonal, plus optional door and window sizes. A custom list uses names you type.
- Each `APP:DIST` reading fills the current step and moves on. Redo, Skip, Back, and tapping a step are there. A repeat of the same reading within a second is treated as a double press.
- The rectangle reports floor area, perimeter, wall area, volume, and squareness against √(L²+W²). The diagonal warns when it is off by more than 1/2 inch. Results use the app's unit setting (ft-in by default).
- Saving writes readings and a room plan into the open project. An unfinished room stays in local storage across a reload.
- A doubtful shot warns without blocking: opposite walls, a meter result that doesn't match its sides, a length under 5 cm or over 60 m, a ceiling outside 6–14 ft, or a reshoot that jumps by more than 10%. Keep stores a checked flag so the note does not return.
- Shots per reading can be 2 or 3. Plain distance presses are averaged (the median when one of three sits apart), the individual shots are kept, and a spread wider than 0.5% or 1/4 in (6 mm) warns before the value is kept. Live can also hold a running mean with Reset and Save mean. Area, volume, and Pythagoras stay one shot. The default is still 1.
- Materials estimates paint, drywall, flooring, and trim from a room, offline. An optional Ask Grok button sends only that estimate if you save your own xAI key on the device.

**App shell** — installable, works offline after the first load, dark / light / high-contrast themes, large tap targets, audit trail.

## Browsers, and the S50

| Where you open it | Bluetooth to the S50 | Everything else |
|---|---|---|
| Chrome or Edge on Android, Windows, macOS, ChromeOS, over https or localhost | Lab can select the meter and log GATT | Works |
| Bluefy on iPhone or iPad (it supplies Web Bluetooth) | Same lab | Works |
| Safari, Chrome, or Firefox on iPhone or iPad | Not possible. The page explains why and links to Bluefy | Works. Type, paste, or import readings |
| Firefox on desktop | Not possible. Same explanation | Works |
| `file://`, or `http://` to a LAN address | Blocked. Web Bluetooth requires a secure context | The UI loads; Bluetooth stays disabled |

Closing the device list, turning Bluetooth off, or dropping the GATT link each get their own message on the lab page. The meter accepts one connection.

## How the S50 connection works

Nathan's meter is not a Smart Life device. Smart Life refuses to pair with it. A Bluefy log from the unit named `S50_M54585` shows a plain serial layout on a Texas Instruments CC254x-style stack:

| | |
|---|---|
| Name | `S50_` plus a serial, for example `S50_M54585` |
| Service | `0000FFF0-0000-1000-8000-00805F9B34FB` |
| FFF1 | notify. This is where a measurement should arrive. |
| FFF2 | read, write, write without response. A read returns the firmware version, ASCII `V9.0.1` on this meter. |
| Second service | `F000FFC0-0451-4000-B000-000000000000`, TI's over-the-air firmware update service (FFC1, FFC2). Never written, never subscribed. |

**Find my S50** matches service FFF0, or a name starting with `S50_`, `S50`, `Mileseey`, or `MS`. **Show all devices** is the wide list. Bluefy does not apply manufacturer-data filters.

After connect the lab subscribes to FFF1, reads FFF2, and logs every notification as hex and ASCII. A frame that contains a number and a unit (plain ASCII, or the `00 FF 01 44 … 17` layout published for the UNI-T LM60BS, which uses the same service shape) becomes a live reading that can be saved into a project. Anything else stays in the log only.

Pressing measure on the meter sends an `APP:DIST` frame on FFF1. A distance is 20 bytes. Area mode is 36 bytes (length byte `0x18`) and may arrive split across notifications; the app buffers until `10 + length + 2` bytes are in. No start command is required, and nothing is written to FFF2. The distance is a little-endian count at bytes 10–13. `S50_DIST_SCALE_M` is `0.0001` (0.1 mm per count). The last two bytes are CRC-16/XMODEM of every byte before them (`0 .. 10 + length`), stored little-endian. A bad checksum is logged and is not saved. A finished area frame is one result: the area, both sides, and the perimeter. Volume (mode `0x06`) is one volume from three sides. Pythagoras (mode `0x0a`) is one length, the longer input labeled the hypotenuse. Shots before the final flag are progress and are not saved. The TI OAD service is never written.

A normal session is: meter on, Find my S50 (or Show all devices), stay connected, press measure once, save the reading, then copy or share the log. Bluefy ignores the download link. Compact view collapses the long service list.

`requestDevice()` has to run in the same tap that the user made. The lab calls it directly. Waiting on a dynamic `import()` first is what made Chrome reject the chooser with a user-gesture error.

## Run locally

```bash
cd measureledger
python3 -m http.server 8000   # or: npx serve .
# open http://localhost:8000
npm test                       # node --test, no dependencies
```

Opening `index.html` via `file://` will not work. ES modules and the service worker need http, and Web Bluetooth additionally needs a secure context. `localhost` counts.

## Deploy

Push to a repository, then Settings → Pages → deploy from branch `main`, folder `/`. Paths are relative, so the app works under `/<repo>/`. Serve it with https if a phone should use Bluetooth; an `http://192.168…` address is not a secure context.

On every release, bump `APP_VERSION` in `js/version.js` so installed copies pick up the new files. The current cache name is `measureledger-v0.2.21`, derived from that constant. Decimal feet show three places, including trailing zeros (`4.100 ft`), the same way the S50 screen does. Feet-and-inches and metric lengths are unchanged. DXF coordinates stay at full precision.

## Releases

Pushes to `main` publish a GitHub Release from `APP_VERSION` in `js/version.js`. The workflow creates the tag `v<version>` and generates notes from pull requests merged since the previous tag. If that tag already exists, nothing new is published.

## Tech stack

- HTML, CSS, and ES modules. No bundler and no runtime dependencies.
- Hash router in `js/app.js`.
- `localStorage` for projects, readings, plans, and the audit log. IndexedDB for photos and voice.
- A hand-written XLSX writer and a DXF R12 writer, so export works offline.
- Service worker precache. Web app manifest, PNG and SVG icons.
- Web Bluetooth for the S50 lab (`js/ble.js`).
- Tests are `node --test` (Node's built-in runner).

## Layout

```
index.html  manifest.webmanifest  sw.js
css/app.css
js/app.js         UI and router
js/units.js       parse, format, convert
js/calc.js        calculators, including roof pitch and earthworks
js/csv.js         CSV and paste import
js/model.js       schema v3
js/store.js       localStorage, audit, compare, backup reminder
js/templates.js   job templates
js/forms.js       job forms filled from readings
js/media.js       IndexedDB media
js/photos.js      photo and voice UI
js/sketch-geom.js plan geometry, SVG, points CSV
js/sketch.js      plan editor
js/dxf.js         DXF writer
js/xlsx.js        XLSX writer
js/report.js      print report
js/ble.js         S50 / Web Bluetooth
docs/             DATA_MODEL.md, SCREENS.md, BLUETOOTH.md, screenshots/
tests/            node --test
```

## Data

Everything typed into the app stays in this browser. Export a backup from **More → Export full backup**. Photos and voice notes are in IndexedDB and are included in that file, so backups can be large. See [docs/DATA_MODEL.md](docs/DATA_MODEL.md).

## Limits

- A decoded `APP:DIST` reading can be saved. The scale constant is `S50_DIST_SCALE_M` (currently 0.1 mm per count). Other `APP:*` frames stay in the log. The TI OAD firmware service is never written.
- No background capture. The page has to stay open.
- One Bluetooth connection at a time.
- Single device, plus backup files. There is no account sync.
