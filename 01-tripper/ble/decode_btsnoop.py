"""
Decode an Android Bluetooth HCI snoop log (btsnoop_hci.log) into a CSV of ATT packets:
writes the phone sent to the pod, and notifications the pod sent back.

  python decode_btsnoop.py btsnoop_hci.log --out att_log.csv
  python decode_btsnoop.py btsnoop_hci.log --summary      # which handles carry traffic, sizes, examples

No dependencies (standard library only). Handles the H4 (1002) and H1 (1001) datalinks.
Fragmented ATT packets (longer than one ACL packet) are reassembled per connection.
"""
import argparse
import collections
import csv
import struct

ATT_OPS = {0x12: "write_req", 0x52: "write_cmd", 0x1B: "notify", 0x1D: "indicate", 0x0B: "read_rsp", 0x0A: "read_req", 0x16: "prep_write"}
EPOCH_DELTA_US = 0x00DCDDB30F2F8000  # btsnoop epoch (year 0) to Unix epoch, in microseconds


def records(path):
    with open(path, "rb") as f:
        hdr = f.read(16)
        if hdr[:8] != b"btsnoop\x00":
            raise SystemExit("Not a btsnoop file")
        _version, datalink = struct.unpack(">II", hdr[8:16])
        while True:
            rec = f.read(24)
            if len(rec) < 24:
                return
            _orig, incl, flags, _drops, ts = struct.unpack(">IIIIq", rec)
            data = f.read(incl)
            yield datalink, flags, (ts - EPOCH_DELTA_US) / 1e6, data


def decode(path):
    partial = {}  # acl handle -> [expected_len, bytes, direction, time]
    for datalink, flags, t, data in records(path):
        if datalink == 1002:  # H4: first byte is the packet type (0x02 = ACL data)
            if not data or data[0] != 0x02:
                continue
            data = data[1:]
        elif datalink == 1001:  # H1: flags bit 1 set = command/event, clear = ACL data
            if flags & 0x02:
                continue
        else:
            continue
        if len(data) < 4:
            continue
        hf, _acl_len = struct.unpack("<HH", data[:4])
        conn, pb = hf & 0x0FFF, (hf >> 12) & 0x3
        payload = data[4:]
        direction = "received" if flags & 0x01 else "sent"
        if pb == 0x1:  # continuation fragment
            if conn in partial:
                partial[conn][1] += payload
            else:
                continue
        else:
            if len(payload) < 4:
                continue
            l2_len, _cid = struct.unpack("<HH", payload[:4])
            partial[conn] = [l2_len, bytearray(payload), direction, t]
        exp, buf, d, t0 = partial[conn]
        if len(buf) - 4 < exp:
            continue
        del partial[conn]
        l2_len, cid = struct.unpack("<HH", bytes(buf[:4]))
        if cid != 0x0004:  # ATT only
            continue
        att = bytes(buf[4:4 + l2_len])
        op = att[0]
        if op not in ATT_OPS or len(att) < 3:
            continue
        handle = struct.unpack("<H", att[1:3])[0] if op != 0x0B else 0
        value = att[3:] if op != 0x0B else att[1:]
        yield {"time": f"{t0:.6f}", "conn": conn, "direction": d, "opcode": ATT_OPS[op], "handle": f"0x{handle:04x}", "len": len(value), "hex": value.hex()}


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("log")
    ap.add_argument("--out", default="att_log.csv")
    ap.add_argument("--summary", action="store_true")
    a = ap.parse_args()
    rows = list(decode(a.log))
    with open(a.out, "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=["time", "conn", "direction", "opcode", "handle", "len", "hex"])
        w.writeheader()
        w.writerows(rows)
    print(f"{len(rows)} ATT packets -> {a.out}")
    if a.summary:
        by = collections.defaultdict(list)
        for r in rows:
            by[(r["direction"], r["opcode"], r["handle"])].append(r)
        print("\ndirection  opcode     handle   count  lengths      first / last value")
        for (d, op, h), rs in sorted(by.items(), key=lambda kv: -len(kv[1])):
            lens = sorted({r["len"] for r in rs})
            print(f"{d:<10} {op:<10} {h}  {len(rs):>5}  {str(lens[:4]):<12} {rs[0]['hex'][:40]} / {rs[-1]['hex'][:40]}")
        print("\nTip: the navigation handle is usually the one with many 'sent' writes whose bytes change when the turn or distance changes.")


if __name__ == "__main__":
    main()
