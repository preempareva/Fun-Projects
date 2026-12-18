# Tripper

A ride navigator with a phone-style map and a mirror of a small round handlebar pod. Plan a route, then ride it with live GPS or a simulation, and the pod shows speed, the next turn and the ETA.

## Features
- **Route planning**: type a start and a destination (or tap the pin to use your GPS). Places are found with Nominatim and the road route comes from OSRM, both from OpenStreetMap. No Google Maps data is used.
- **Pod mirror** with two screens:
  - **Cruise**: speed, trip distance, ride time and a clock.
  - **Navigation**: a mini map, a turn arrow, the distance to the turn, the street name, the distance left and the ETA.
- **Simulated ride** at 4x speed. It slows down for turns, so you can check the pod without going outside.
- **Live GPS ride**: progress is measured along the route. If you are more than 60 m off the route for 3 readings in a row, it plans a new route.
- **Ride log**: every ride is saved in this browser. You can download any ride as a GPX file for Strava or Komoot.

## Run
Serve the repo root (`serve.cmd`), then open `/01-tripper/`. GPS needs http on localhost or https, so it works on GitHub Pages.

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

When the packet format is clear, the web app's pod screen is the place to map speed and turn data to it.
