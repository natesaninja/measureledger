# Bluetooth and the Mileseey S50

Nathan's meter is a plain serial device, not a Smart Life / Tuya meter. Smart Life refuses to pair with it. Two Bluefy sessions on the unit named `S50_M54585` (four connects in the second session) show the same GATT layout every time.

| UUID | Role |
|---|---|
| Name `S50_` plus a serial | Advertised name after connect, for example `S50_M54585` |
| `0000FFF0-0000-1000-8000-00805F9B34FB` | Serial service |
| `FFF1` | Notify only. One `APP:DIST` frame per press of the measure button (20 bytes for a distance, 36 in area mode). No start command. |
| `FFF2` | Read, write, write without response. A read returns ASCII `V9.0.1` (hex `56 39 2e 30 2e 31`), the firmware version. |
| `F000FFC0-0451-4000-B000-000000000000` | Texas Instruments OAD firmware-update service. Characteristics FFC1 and FFC2 are write and notify. This service is never read, never subscribed, and never written. A write here can brick the meter. |

Bluefy prints short UUIDs (`FFF0`, `FFF1`). Those are the 16-bit codes on the Bluetooth base UUID.

An earlier note, from ImageMeter's [Smart Life write-up](https://www.imagemeter.com/manual/bluetooth/mileseey-tuya/), grouped the S50 with encrypted Tuya models and marked it untested. The GATT log contradicts that for this hardware. FCC ID [2AEOGS50](https://fccid.io/2AEOGS50) confirms BLE at 2402–2480 MHz and does not publish UUIDs.

## Frame

Six distance presses produced six 20-byte notifications, with no write to FFF2. Bytes 0–7 are ASCII `APP:DIST`. Byte 8 is the payload length (`0x08` for those frames, `0x18` for a 36-byte area frame) and byte 9 is `00`. The whole frame is `10 + length + 2` bytes. Bytes 10–13 are a little-endian count: 25620, 25900, 26430, 26620, 29200, 34980 on the distance shots. Byte 15 is the mode (`0x00` distance, `0x05` area). Bytes 16–17 are flags (`0x0001` intermediate, `0x0080` final). The last two bytes are CRC-16/XMODEM (poly `0x1021`, init 0, not reflected) of every preceding byte, stored little-endian. On a 20-byte frame that is bytes 0–17. A bad checksum is logged and rejected.

Area mode adds, after the flags: area as a little-endian count in 0.001 m², perimeter in 0.1 mm, side 2, then side 1. `0x7fffffff` means that field is empty. An intermediate area shot is shown as the current distance. The final shot is one area result (both sides and the perimeter), not a second plain distance.

Volume (mode `0x06`) uses the same slots differently: `[18]` is the volume in 0.001 m³, `[22]` is side 3, `[26]` side 2, `[30]` side 1. Flags `1` and `2` are progress (`Volume 2/3`) and are not saved. Flag `0x80` is the one volume entry. Pythagoras 2-point (mode `0x0a`) stores the result length in 0.1 mm at `[18]`; the longer of `[22]` and `[26]` is the hypotenuse and the shorter is the leg. Any flag other than `0x80` is an intermediate shot. An unknown mode stays `mode N` plus the current distance.

`S50_DIST_SCALE_M` is `0.0001`, so those counts are 2.562 m through 3.498 m (0.1 mm per count). The scale is not yet confirmed against the meter's display. Change that one constant if the meter's display disagrees. The lab shows the reading in the unit selected in the app. Any other `APP:*` tag is logged as unknown and is not saved.

`writeFff2` still refuses every characteristic except FFF2, and the page does not call it. The OAD service is never written.

## What the app does

- Find my S50 filters, as separate OR entries: service FFF0, name prefix `S50_`, plus `S50`, `Mileseey`, and `MS`. `optionalServices` includes FFF0 so Chrome will return that service. Bluefy still skips `manufacturerData`. Show all devices remains.
- `getPrimaryServices()` is the only discovery call. The lab does not call `getPrimaryService` for UUIDs the meter did not return. Those calls were the code-2 lines in the earlier log.
- FFF1 is subscribed. Each notification is logged as hex and ASCII. A short `APP:DIST` becomes a length in metres (`count * S50_DIST_SCALE_M`). A final area frame becomes one area. A final volume frame becomes one volume. A final Pythagoras frame becomes one length. Intermediate volume and Pythagoras shots are progress only. An unknown mode is shown as `mode N` plus the current distance, with the hex left in the log. Other `APP:*` tags are logged as unknown. `V9.0.1` is not a distance. Nothing is written to FFF2.
- FFF2 is read and not written.
- The OAD service is listed and then skipped. No read, no notify subscription, no write.

## How to test

1. Turn the S50 on and wait for the Bluetooth icon.
2. Open the lab in Bluefy. Find my S50, or Show all devices if the short list is empty.
3. Leave the page open and press measure. The reading should appear without a start command.
4. Compare it with the display. If the scale is wrong, only `S50_DIST_SCALE_M` needs to change.
5. Save it into a project. Copy or Share the log. Bluefy ignores Download.

Hand entry, paste, and CSV import do not use Bluetooth.
