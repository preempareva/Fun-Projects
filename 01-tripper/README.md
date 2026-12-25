# Tripper

A ride navigator with a phone-style map and a mirror of a small round handlebar pod. Plan a route, then ride it with live GPS or a simulation, and the pod shows speed, the next turn and the ETA.

## Status
Tags are explained in [the root README](../README.md#status-tags).

| Feature | Status |
|---|---|
| Place search (Nominatim): 1 request per second at most, cached, de-duplicated | BUILT+TESTED (unit) |
| Routing via the OSRM public demo server (car profile) | BUILT+TESTED (smoke test against the live server) |
| Routing via Valhalla, motorcycle or car, avoid motorways | BUILT+TESTED (unit; one live check against the FOSSGIS public server) |
| Routing via GraphHopper (your key or your server) | BUILT (parser unit-tested; never run against a live GraphHopper server) |
| Pod mirror: Cruise and Navigation screens | BUILT+TESTED (smoke) |
| Simulated ride at 4x speed | SIMULATED (smoke) |
| Live GPS ride, rerouting when off the route | BUILT (needs a real ride, see TESTING.md) |
| Ride log: totals, delete with undo, track on a map, GPX export | BUILT+TESTED (smoke: totals; map and GPX by hand) |
| Search bar with swap, recent destinations, route by right-click / long-press on the map | BUILT+TESTED (smoke: recent places) |
| Arrival time, route progress ring on the pod, tappable turn list, night map | BUILT+TESTED (smoke: arrival time and ring) |
| Spoken turn prompts (browser speech): early warning scaled to speed, then "now" | BUILT (spoken-distance rounding unit-tested; voice quality depends on the system's voices) |
| "Then" hint for two turns close together (within 150 m): "then right" on the pod, "..., then turn right" in the voice prompt | BUILT+TESTED (unit; smoke checks the pod field) |
| Off route: the pod shows "Off route · rerouting...", only one reroute at a time, the view stays on the rider, and a failed reroute keeps the old route (no made-up demo route mid-ride) | BUILT (needs a real ride) |
| During a ride: Route and a second Start ride are blocked; rides under 30 m are not saved; refused location permission ends the ride with a clear message | BUILT+TESTED (smoke: blocked route, locked Start, short ride skipped; permission path by hand) |
| Map library offline: a plain "needs an internet connection" message instead of a broken page; Enter in From also routes; turn list works from the keyboard | BUILT |
| Coordinates in either box ("18.52, 73.85", or a dropped pin left in a box after Swap) are used as they are, not searched | BUILT+TESTED (unit; Swap after a dropped pin checked in headless Edge) |
| Empty "From": asks for one GPS fix (gives up after 6 s), else starts from the middle of the map and says so. Empty "Where to?" asks for a destination instead of routing somewhere made up | BUILT (checked in headless Edge) |
| Practice ride on/off, its speed and "Switch by itself" are remembered in this browser; "Defaults" in Route options only fills the form until you press Save | BUILT (checked in headless Edge) |
| Screen kept awake during a ride (Wake Lock API) | BUILT (Chrome / Edge / Safari 16.4+; silently skipped elsewhere) |
| `ble/` decode, scan, log and replay scripts | BUILT (decoder checked once on a synthetic log; nothing tried on the real pod yet) |
| Web app sending data to the real pod over Bluetooth | PLANNED |
| Offline maps | PLANNED (you need a data connection) |
| Sample data on first run: four made-up Pune rides in Ride logs (tagged "sample", "Clear sample data" removes them) and three recent places; loaded once, never again after you clear them | BUILT+TESTED (smoke: seeds) |
| Light and dark theme (toggle at the top right, follows the device until you pick one); the phone body and the pod stay dark like the real hardware | BUILT (checked by eye in headless Edge screenshots, desktop and phone width) |

## Routing: be honest about the servers
The **Routing** button picks the engine. The phone screen always shows which one is active.
- **OSRM public demo** (default): car profile only, fair use only, and sometimes slow or down. It is fine for testing, but don't rely on it during a real ride.
- **Valhalla**: the default address is the FOSSGIS public server, also fair use. It has a real **motorcycle** profile and can **avoid motorways where possible**.
- **GraphHopper**: graphhopper.com needs your own API key, which stays in this browser. A self-hosted server needs no key. The `scooter` profile avoids motorways.
- For real use, run your own [Valhalla](https://github.com/valhalla/valhalla), [GraphHopper](https://github.com/graphhopper/graphhopper) or [OSRM](https://github.com/Project-OSRM/osrm-backend) server and enter its address.

Place search uses Nominatim within its [usage policy](https://operations.osmfoundation.org/policies/nominatim/): one search at a time, at least 1.1 s apart, cached in this browser, and no search-as-you-type. Map data is © OpenStreetMap contributors; the attribution is on the map. No Google Maps data is used.

## Run
Double-click `run.cmd` in this folder (or `node shared/run.mjs 01-tripper` from the repo root on any system); it opens `/01-tripper/` in your browser. GPS needs https or localhost, so it works on GitHub Pages.

## Bluetooth tools (`ble/`)
These Python scripts help you work out how a phone app talks to a Bluetooth handlebar pod you own. Use them only with your own hardware, for personal interoperability.

```
pip install -r ble/requirements.txt
```

1. **Capture**: on Android, turn on *Developer options > Enable Bluetooth HCI snoop log*. Ride a few minutes with the official app, then run `adb bugreport bug.zip` and take `btsnoop_hci.log` out of the zip.
2. **Decode**: run `python ble/decode_btsnoop.py btsnoop_hci.log --summary`. It writes `att_log.csv`, which lists every ATT write and notification with its handle. The summary shows which handles the app writes to most.
3. **Find the device**: `python ble/scan.py --name POD` lists nearby devices. `python ble/scan.py --address AA:BB:... --services` dumps the GATT table.
4. **Watch**: `python ble/log_notify.py --address AA:BB:...` logs every notification to a CSV file.
5. **Replay**: `python ble/replay.py --address AA:BB:... --file att_log.csv --handle 0x0012 --heartbeat 1` sends the captured writes again. `--loop` repeats them and `--speed 2` replays twice as fast.

The full checklist is in [TESTING.md](../TESTING.md).
