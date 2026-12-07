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
- `explainBleError()` — maps the chooser being closed, Bluetooth off or missing, a lost user gesture, a non-secure page, and GATT `NetworkError` / `InvalidStateError` to a sentence a person can act on.
- `deviceRequestOptions()` — `{ acceptAllDevices: true, optionalServices }`. There is no name prefix. An S50 may advertise as Mileseey, S50, or with a blank name. Web Bluetooth hides any service that is not listed in `optionalServices` (or in a filter), which is why the Tuya services have to be named before `requestDevice()`.
- `scan(log)` — must be called directly from the tap that opens the chooser. An `await import()` before `requestDevice()` drops the user-gesture token and Chrome rejects the chooser. The module is imported with the app for that reason.

`scan` connects, lists primary services (and, if that list comes back empty, asks again for each Tuya service), reads characteristics that allow read, and subscribes to notify/indicate. Read and subscribe failures are logged. It **never writes** a pairing or session command.

That write is deliberate. ImageMeter documents that the first app to pair one of these lasers stores a six-character key on the meter, and that on at least the D5, D5T, and D9 Pro the laser will not go back to Smart Life afterward. The S50 is the same generation. Pairing it from an untested client could lock Nathan's meter to this browser.

`guessDecodes()` (ASCII number, float32 LE, uint16/uint32 LE millimetres) only helps if a payload is plaintext. Tuya frames are AES-encrypted with a key derived from that pairing key. A guessed number in the log is not a distance.

## Using the lab

1. Close Smart Life. The meter accepts one connection; a second one fails or stays silent.
2. Turn the S50 on and make sure its Bluetooth icon is showing.
3. Open MeasureLedger in Chrome or Edge (Android, Windows, macOS, ChromeOS) or in Bluefy on iOS. The page must be `https` or `localhost`.
4. More → Bluetooth lab → Scan & connect, and pick the meter.
5. Take a known distance. Download the log. A Tuya service UUID in the log confirms the transport. The hex that follows is still encrypted.

Hand entry, paste, and CSV import do not use Bluetooth. They stay available when the API is missing.

## Reconnection

There is no automatic reconnect loop. A drop is announced in the lab (the meter, or Smart Life taking the only connection, is the usual cause). Scan & connect starts a new session. Disconnect calls `gatt.disconnect()`.

## What is still unproven without an S50

- Which transport UUID this hardware advertises (`a201` or `fd50`).
- The advertised local name.
- The exact frame layout inside the encrypted payload, and whether a distance can be recovered without the Smart Life key.
- Whether this S50 firmware accepts an unpair command. Do not experiment with pairing on the only meter.
