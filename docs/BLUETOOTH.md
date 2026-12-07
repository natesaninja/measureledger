# Bluetooth and the Mileseey S50

The S50 is a Smart Life generation Mileseey laser (the same generation as the D5T, D9 Pro, and DP20 Pro). It does not use the older open serial protocol. It talks only to the app that holds its pairing key, and the measurement frames are encrypted.

Sources for that, none of which were re-checked against a physical S50 in this repo:

- ImageMeter's notes on [Mileseey lasers of the Smart Life generation](https://www.imagemeter.com/manual/bluetooth/mileseey-tuya/) and its [supported-device table](https://www.imagemeter.com/manual/bluetooth/devices/) (S50 is listed with the Tuya note).
- Tuya's own GATT layout for the current SDK: service `FD50`, write `00000001-0000-1001-8001-00805F9B07D0`, notify `00000002-0000-1001-8001-00805F9B07D0`, optional read `00000003-…07D0`. See the [TuyaOS BLE porting guide](https://developer.tuya.com/en/docs/iot-device-dev/Porting-Guide-BLE?id=Kam0xjtz4n6e0).
- The older Smart Life layout used by a lot of Tuya BLE devices and by `ha_tuya_ble`: service `0000a201-0000-1000-8000-00805f9b34fb`, notify `00002b10-0000-1000-8000-00805f9b34fb`, write `00002b11-0000-1000-8000-00805f9b34fb`.
- FCC ID [2AEOGS50](https://fccid.io/2AEOGS50): "Laser Distance Meter with BLE", 2402–2480 MHz. The filing does not publish GATT UUIDs.

Which of the two Tuya layouts a given S50 exposes was **not** confirmed on hardware here. `js/ble.js` requests both service UUIDs so Web Bluetooth will actually return whichever one the meter has.

## What the app does

`js/ble.js` exports:

- `bleAvailability()` — feature detection. It is supported only when `navigator.bluetooth.requestDevice` exists and the page is a secure context (`https` or `localhost`). The user agent is not consulted. Bluefy on an iPhone reports an iPhone user agent and still provides the API, so it is allowed through. Safari, Chrome, and Firefox on iOS, and Firefox on desktop, do not provide the API, and the projects screen, Settings, and `#/ble` say so.
- `explainBleError()` — maps the chooser being closed, Bluetooth off or missing, a lost user gesture, a non-secure page, and GATT `NetworkError` / `InvalidStateError` to a sentence. Bluefy rejects a cancelled chooser with the number `2` rather than a `NotFoundError` (the same check the Joy-Con Web Bluetooth demo uses). The sentence says that, and the log still stores the raw name, message, and code.
- `deviceRequestOptions({ mode })` — `all` is `{ acceptAllDevices: true, optionalServices }`. `s50` is an OR of separate filters: service `a201`, service `fd50`, and name prefixes `Mileseey` / `S50` / `MS` (plus the other casings, because `namePrefix` is case-sensitive). On Chrome and Edge a further filter matches Tuya company id `0x07D0`. One filter object is an AND, so those fields are not combined. `optionalServices` is always the full candidate list, because a device that matched only a name still has to grant the GATT services.
- `scan(log, env, mode)` — must be called directly from the tap that opens the chooser. An `await import()` before `requestDevice()` drops the user-gesture token and Chrome rejects the chooser. The module is imported with the app for that reason.

`scan` logs each step that succeeds (device chosen, with name and id, GATT connected, `getPrimaryServices` result, then every service with its characteristics and properties). It also calls `getPrimaryService(uuid)` for every requested UUID that the bulk list did not already return, and logs each hit or miss on its own. Read and subscribe failures are logged with the step name and the raw error. It **never writes** a pairing or session command.

Bluefy and `manufacturerData`: two independent reports (the Joy-Con demo, and SmartParks' BLE settings app) say a `manufacturerData` filter matches nothing in Bluefy, and putting it in the same filter as a name hides devices that the name would have matched. Find my S50 therefore omits that filter when the user agent contains `Bluefy`. Chrome and Edge keep it. If some other browser throws a `TypeError` / `NotSupportedError` that mentions the filter, the lab logs that error and retries once without `manufacturerData`. A cancelled chooser (including Bluefy's `2`) is not retried.

That write is deliberate. ImageMeter documents that the first app to pair one of these lasers stores a six-character key on the meter, and that on at least the D5, D5T, and D9 Pro the laser will not go back to Smart Life afterward. The S50 is the same generation. Pairing it from an untested client could lock Nathan's meter to this browser.

`guessDecodes()` (ASCII number, float32 LE, uint16/uint32 LE millimetres) only helps if a payload is plaintext. Tuya frames are AES-encrypted with a key derived from that pairing key. A guessed number in the log is not a distance.

## Using the lab

1. Close Smart Life. The meter accepts one connection; a second one fails or stays silent.
2. Turn the S50 on and make sure its Bluetooth icon is showing.
3. Open MeasureLedger in Chrome or Edge (Android, Windows, macOS, ChromeOS) or in Bluefy on iOS. The page must be `https` or `localhost`.
4. More → Bluetooth lab → **Find my S50**. The short list is Tuya services and the name prefixes above. **Show all devices** is the wide list.
5. In Bluefy the rows are often unnamed. Open the chooser once with the meter off and once with it on. The row that appears only when the meter is on is the S50.
6. Take a known distance. Copy, share, or download the log. Bluefy ignores the download link, so use Copy or Share there; Download on that browser shows the log in a text box instead. Compact view hides the long service-UUID list. Every failure line has `step`, `name`, `message`, and `code`. A Tuya service UUID in the log confirms the transport. The hex that follows is still encrypted.

Hand entry, paste, and CSV import do not use Bluetooth. They stay available when the API is missing.

## Reconnection

There is no automatic reconnect loop. A drop is announced in the lab (the meter, or Smart Life taking the only connection, is the usual cause). Scan & connect starts a new session. Disconnect calls `gatt.disconnect()`.

## What is still unproven without an S50

- Which transport UUID this hardware advertises (`a201` or `fd50`).
- The advertised local name.
- The exact frame layout inside the encrypted payload, and whether a distance can be recovered without the Smart Life key.
- Whether this S50 firmware accepts an unpair command. Do not experiment with pairing on the only meter.
