"""
Replay captured packets to the pod to prove we can drive it.

Input file: one packet per line, either
    <characteristic-uuid-or-handle> <hex> [delay_ms]
or the CSV written by decode_btsnoop.py (direction=sent rows are replayed, using the handle column).
Lines starting with # are ignored.

  python replay.py --address AA:BB:CC:DD:EE:FF --file packets.txt
  python replay.py --address AA:BB:CC:DD:EE:FF --file att_log.csv --handle 0x002a --loop

--heartbeat repeats the last packet every N seconds, which is how a phone app keeps
the pod from timing out and "sticking" on an old instruction.

Needs: pip install bleak
"""
import argparse
import asyncio
import csv
import time

from bleak import BleakClient


def load(path, only_handle):
    packets = []
    if path.lower().endswith(".csv"):
        with open(path, encoding="utf-8") as f:
            rows = list(csv.DictReader(f))
        t0 = None
        for r in rows:
            if r.get("direction") != "sent" or r.get("opcode") not in ("write_req", "write_cmd"):
                continue
            h = int(r["handle"], 16)
            if only_handle is not None and h != only_handle:
                continue
            t = float(r["time"])
            delay = 0 if t0 is None else max(0, (t - t0) * 1000)
            t0 = t
            packets.append((h, bytes.fromhex(r["hex"]), delay, r["opcode"] == "write_req"))
    else:
        with open(path, encoding="utf-8") as f:
            for line in f:
                line = line.strip()
                if not line or line.startswith("#"):
                    continue
                parts = line.split()
                target = int(parts[0], 16) if parts[0].lower().startswith("0x") else parts[0]
                packets.append((target, bytes.fromhex(parts[1]), float(parts[2]) if len(parts) > 2 else 200, True))
    return packets


async def run(address, packets, loop, heartbeat, speed):
    async with BleakClient(address) as client:
        by_handle = {ch.handle: ch for s in client.services for ch in s.characteristics}
        print(f"Connected. {len(packets)} packets.")
        while True:
            last = None
            for target, data, delay_ms, response in packets:
                await asyncio.sleep(delay_ms / 1000 / speed)
                ch = by_handle.get(target, target) if isinstance(target, int) else target
                await client.write_gatt_char(ch, data, response=response)
                print(f"{time.strftime('%H:%M:%S')} -> {target if isinstance(target, str) else hex(target)} {data.hex()}")
                last = (ch, data, response)
            if heartbeat and last:
                print(f"Heartbeat every {heartbeat}s (Ctrl+C to stop)")
                while True:
                    await asyncio.sleep(heartbeat)
                    await client.write_gatt_char(last[0], last[1], response=last[2])
            if not loop:
                break


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--address", required=True)
    ap.add_argument("--file", required=True)
    ap.add_argument("--handle", type=lambda s: int(s, 16), help="only replay this ATT handle (hex) from a CSV")
    ap.add_argument("--loop", action="store_true")
    ap.add_argument("--heartbeat", type=float, default=0, help="resend the last packet every N seconds")
    ap.add_argument("--speed", type=float, default=1.0, help="replay speed multiplier")
    a = ap.parse_args()
    packets = load(a.file, a.handle)
    if not packets:
        raise SystemExit("No packets to replay.")
    try:
        asyncio.run(run(a.address, packets, a.loop, a.heartbeat, a.speed))
    except KeyboardInterrupt:
        print("Stopped.")


if __name__ == "__main__":
    main()
