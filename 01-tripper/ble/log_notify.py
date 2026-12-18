"""
Subscribe to every notify/indicate characteristic on the pod and log each packet with a timestamp.
Use it to see what the pod sends back (acks, heartbeats, button presses).

  python log_notify.py --address AA:BB:CC:DD:EE:FF --out notify_log.csv

Needs: pip install bleak
"""
import argparse
import asyncio
import csv
import time

from bleak import BleakClient


async def run(address, out_path, seconds):
    with open(out_path, "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(["time", "handle", "uuid", "hex", "ascii"])
        async with BleakClient(address) as client:
            print(f"Connected. Logging to {out_path}. Ctrl+C to stop.")
            subs = []
            for svc in client.services:
                for ch in svc.characteristics:
                    if "notify" in ch.properties or "indicate" in ch.properties:
                        def handler(sender, data, ch=ch):
                            row = [f"{time.time():.3f}", ch.handle, ch.uuid, data.hex(),
                                   "".join(chr(b) if 32 <= b < 127 else "." for b in data)]
                            w.writerow(row)
                            f.flush()
                            print(" ".join(map(str, row)))
                        await client.start_notify(ch, handler)
                        subs.append(ch)
                        print(f"Subscribed: handle {ch.handle} {ch.uuid}")
            if not subs:
                print("No notify/indicate characteristics found.")
                return
            try:
                await asyncio.sleep(seconds if seconds > 0 else 10**9)
            finally:
                for ch in subs:
                    try:
                        await client.stop_notify(ch)
                    except Exception:
                        pass


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--address", required=True)
    ap.add_argument("--out", default="notify_log.csv")
    ap.add_argument("--seconds", type=float, default=0, help="0 = until Ctrl+C")
    a = ap.parse_args()
    try:
        asyncio.run(run(a.address, a.out, a.seconds))
    except KeyboardInterrupt:
        print("Stopped.")


if __name__ == "__main__":
    main()
