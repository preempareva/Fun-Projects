"""Run the market watcher once: `python -m marketlens.watcher [--force]`. See modules/watch.py.

Scheduled after the close on trading days by scripts/watch-daily.cmd. It never places an order.
"""
import logging
import sys

from .db import new_session
from .modules import watch


def main() -> int:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
    db = new_session()
    try:
        out = watch.run(db, force="--force" in sys.argv)
    finally:
        db.close()
    if out.get("skipped"):
        print(out["message"])
        return 0
    print(f"Watched the close of {out['run_on']}: {out['fetched']} fetched ({out['failed']} failed), "
          f"{out['graded']} calls graded, {out['made']} new calls, {out['seconds']} s.")
    for line in out["backtest_lines"]:
        print("  backtest:", line)
    for line in out["live_lines"]:
        print("  live:    ", line)
    return 0


if __name__ == "__main__":
    sys.exit(main())
