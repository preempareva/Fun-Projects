"""
Find the pod and list everything it exposes over Bluetooth LE.

  python scan.py                 # list nearby devices
  python scan.py --name Tripper  # only names containing "Tripper"
  python scan.py --address AA:BB:CC:DD:EE:FF --services   # connect and dump services/characteristics

Needs: pip install bleak
"""
import argparse
import asyncio

from bleak import BleakClient, BleakScanner


async def scan(name_filter, seconds):
    print(f"Scanning for {seconds}s...")
    found = await BleakScanner.discover(timeout=seconds, return_adv=True)
    rows = []
    for dev, adv in found.values():
        name = dev.name or adv.local_name or ""
        if name_filter and name_filter.lower() not in name.lower():
            continue
        rows.append((adv.rssi, dev.address, name, adv.service_uuids, adv.manufacturer_data))
    for rssi, addr, name, uuids, mfr in sorted(rows, reverse=True):
        print(f"{rssi:>4} dBm  {addr}  {name or '(no name)'}")
        for u in uuids:
            print(f"           service {u}")
        for cid, data in mfr.items():
            print(f"           manufacturer 0x{cid:04x}: {data.hex()}")
    if not rows:
        print("Nothing found. Is the pod on and not connected to the phone? (Most pods accept one connection.)")


async def dump(address):
    async with BleakClient(address) as client:
        print(f"Connected to {address}. MTU {client.mtu_size}")
        for svc in client.services:
            print(f"\nService {svc.uuid}  ({svc.description})")
            for ch in svc.characteristics:
                props = ",".join(ch.properties)
                value = ""
                if "read" in ch.properties:
                    try:
                        value = " value=" + (await client.read_gatt_char(ch)).hex()
                    except Exception as exc:  # some reads need pairing
                        value = f" (read failed: {exc})"
                print(f"  handle {ch.handle:>4}  {ch.uuid}  [{props}]{value}")
                for d in ch.descriptors:
                    print(f"      descriptor {d.handle:>4} {d.uuid}")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--name", help="filter by name substring")
    ap.add_argument("--address", help="device address to connect to")
    ap.add_argument("--services", action="store_true", help="connect and dump GATT services")
    ap.add_argument("--seconds", type=float, default=8)
    a = ap.parse_args()
    if a.address and a.services:
        asyncio.run(dump(a.address))
    else:
        asyncio.run(scan(a.name, a.seconds))


if __name__ == "__main__":
    main()
