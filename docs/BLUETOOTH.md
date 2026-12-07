# Bluetooth and the Mileseey S50

Nathan's meter is a plain serial device, not a Smart Life / Tuya meter. Smart Life refuses to pair with it. Two Bluefy sessions on the unit named `S50_M54585` (four connects in the second session) show the same GATT layout every time.

| UUID | Role |
|---|---|
| Name `S50_` plus a serial | Advertised name after connect, for example `S50_M54585` |
| `0000FFF0-0000-1000-8000-00805F9B34FB` | Serial service |
| `FFF1` | Notify only. Subscribing succeeds. No notification has been captured yet. |
| `FFF2` | Read, write, write without response. A read returns ASCII `V9.0.1` (hex `56 39 2e 30 2e 31`), the firmware version. |
| `F000FFC0-0451-4000-B000-000000000000` | Texas Instruments OAD firmware-update service. Characteristics FFC1 and FFC2 are write and notify. This service is never read, never subscribed, and never written. A write here can brick the meter. |

Bluefy prints short UUIDs (`FFF0`, `FFF1`). Those are the 16-bit codes on the Bluetooth base UUID.

An earlier note, from ImageMeter's [Smart Life write-up](https://www.imagemeter.com/manual/bluetooth/mileseey-tuya/), grouped the S50 with encrypted Tuya models and marked it untested. The GATT log contradicts that for this hardware. FCC ID [2AEOGS50](https://fccid.io/2AEOGS50) confirms BLE at 2402–2480 MHz and does not publish UUIDs.

## Does a measurement need a start command?

No published Mileseey S50 command writes a payload to FFF2.

The closest public laser with this shape is the UNI-T LM60BS, captured with nRF Connect and written up for [magicplan](https://magicplan.canny.io/feature-requests/p/support-for-uni-t-lm60bs-bluetooth-laser-meter-protocol-details-included). On that meter FFF1 carries measurements after the physical measure button. The write-up does not document a byte string that starts a measurement. Its frames are `00 FF 01 44`, then zero-padded ASCII, a unit (`m`, `ft`, `in`, `ft`+`in`, `m2`, `m3`), then `17`.

FFF0 / FFF1 notify / FFF2 write is also the usual Texas Instruments CC254x serial port (the same chip family as the OAD service). On a transparent serial module, the laser MCU pushes a reading when the button is pressed, and a write to FFF2 would be an undocumented command to that MCU.

FFF2 on this S50 already answers a read with the firmware version, so the link is up without a handshake. Nathan's logs have zero FFF1 notifications, and each connect was torn down within a few seconds, so it is not yet known whether the button was pressed while the link was up.

**Send start command** is on the lab page. `S50_FFF2_START` is null. Pressing the button writes nothing and logs that fact, including that zero bytes were sent. It will not grow a guessed payload. A future command has to be real bytes from a capture, and `writeFff2` logs those bytes before the write. It refuses every characteristic except FFF2.

## What the app does

- Find my S50 filters, as separate OR entries: service FFF0, name prefix `S50_`, plus `S50`, `Mileseey`, and `MS`. `optionalServices` includes FFF0 so Chrome will return that service. Bluefy still skips `manufacturerData`. Show all devices remains.
- `getPrimaryServices()` is the only discovery call. The lab does not call `getPrimaryService` for UUIDs the meter did not return. Those calls were the code-2 lines in the log. Bluefy uses code 2 both for a cancelled chooser and for a missing service; the log names the step so the two are not the same sentence.
- FFF1 is subscribed. Each notification is logged as hex and ASCII. `decodeS50Payload` accepts a number with a unit, either as plain ASCII or inside the UNI-T frame above. `V9.0.1` is not a distance. A decoded reading can be saved into a project. Unknown frames stay in the log.
- FFF2 is read. It is not written unless Send start command has a documented payload.
- The OAD service is listed and then skipped. No read, no notify subscription, no write.

## How to test

1. Turn the S50 on and wait for the Bluetooth icon.
2. Open the lab in Bluefy. Find my S50, or Show all devices if the short list is empty.
3. Leave the page open. Press the measure button once. Do not reconnect first.
4. If a reading appears, save it into a project and copy the log. If the log still has no `notify` line, press Send start command (it will record that nothing was written) and copy the log anyway.
5. Copy or Share the log. Bluefy ignores Download.

Hand entry, paste, and CSV import do not use Bluetooth.
