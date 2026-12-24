"""Local Postgres for development, without Docker.

Uses the Postgres 17 binaries from the npm package in tools/devdb (run `npm install` there once).
    uv run --project api python scripts/devdb.py init     # first time: initdb, start, create roles and databases, migrate
    uv run --project api python scripts/devdb.py start | stop | status
    uv run --project api python scripts/devdb.py migrate  # apply migrations to tenderbridge and tenderbridge_test
    uv run --project api python scripts/devdb.py wipe     # delete all development data (then: python -m tenderbridge.sample)
With Docker, `docker compose up db` gives the same thing (see docker-compose.yml).
"""
import os
import socket
import subprocess
import sys
import time
from pathlib import Path

import psycopg

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / ".devdb" / "data"
LOG = ROOT / ".devdb" / "pg.log"
BIN = ROOT / "tools" / "devdb" / "node_modules" / "@embedded-postgres" / ("windows-x64" if os.name == "nt" else "linux-x64") / "native" / "bin"
PORT = 54331
OWNER, OWNER_PW = "tenderbridge", "devpass"
APP, APP_PW = "tenderbridge_app", "devapp"
DBS = ["tenderbridge", "tenderbridge_test"]
TABLES = ("jobs, audit_log, payments, invoices, change_requests, deliveries, milestones, contracts, submissions, approvals, "
          "price_lines, task_evidence, tasks, amendments, requirements, tender_versions, tender_access, tenders, "
          "vault_versions, vault_documents, experience, turnover, counters, users, companies")


def exe(name: str) -> str:
    p = BIN / (name + (".exe" if os.name == "nt" else ""))
    if not p.exists():
        sys.exit(f"Postgres binaries not found at {BIN}. Run: cd tools/devdb && npm install")
    return str(p)


def up() -> bool:
    with socket.socket() as s:
        s.settimeout(0.5)
        return s.connect_ex(("127.0.0.1", PORT)) == 0


def start() -> None:
    if up():
        print(f"already running on {PORT}")
        return
    flags = subprocess.DETACHED_PROCESS | subprocess.CREATE_NEW_PROCESS_GROUP if os.name == "nt" else 0
    subprocess.Popen([exe("pg_ctl"), "-D", str(DATA), "-l", str(LOG), "-o", f"-p {PORT} -c listen_addresses=127.0.0.1", "start"],
                     creationflags=flags, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, close_fds=True)
    for _ in range(60):
        # the port opens before Postgres accepts logins ("the database system is starting up"), so wait for a real connection
        if up() and ready():
            print(f"running on 127.0.0.1:{PORT}")
            return
        time.sleep(0.5)
    sys.exit("Postgres did not start; see " + str(LOG))


def ready() -> bool:
    try:
        owner_conn().close()
        return True
    except psycopg.OperationalError:
        return False


def stop() -> None:
    subprocess.run([exe("pg_ctl"), "-D", str(DATA), "stop", "-m", "fast"], check=False)


def owner_conn(db: str = "postgres") -> psycopg.Connection:
    return psycopg.connect(host="127.0.0.1", port=PORT, user=OWNER, password=OWNER_PW, dbname=db, autocommit=True)


def provision() -> None:
    with owner_conn() as c:
        if not c.execute("select 1 from pg_roles where rolname = %s", (APP,)).fetchone():
            c.execute(f"create role {APP} login password '{APP_PW}' nosuperuser nobypassrls nocreatedb nocreaterole")
        for db in DBS:
            if not c.execute("select 1 from pg_database where datname = %s", (db,)).fetchone():
                c.execute(f"create database {db} owner {OWNER}")
            c.execute(f"grant connect on database {db} to {APP}")
    print("roles and databases ready")


def migrate() -> None:
    for db in DBS:
        url = f"postgresql+psycopg://{OWNER}:{OWNER_PW}@127.0.0.1:{PORT}/{db}"
        subprocess.run([sys.executable, "-m", "alembic", "-x", f"url={url}", "upgrade", "head"], cwd=ROOT / "api", check=True)
        print("migrated", db)


def wipe() -> None:
    """Delete all data in the development database (not the test one). Tables and policies stay."""
    with owner_conn("tenderbridge") as c:
        c.execute(f"TRUNCATE {TABLES} RESTART IDENTITY CASCADE")
    print("development data deleted")


def init() -> None:
    if not DATA.exists():
        DATA.parent.mkdir(parents=True, exist_ok=True)
        pw = DATA.parent / "pw.txt"
        pw.write_text(OWNER_PW)
        subprocess.run([exe("initdb"), "-D", str(DATA), "-U", OWNER, f"--pwfile={pw}", "-A", "scram-sha-256", "-E", "UTF8", "--locale=C"], check=True)
        pw.unlink()
    start()
    provision()
    migrate()


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else "status"
    {"init": init, "start": start, "stop": stop, "migrate": migrate, "provision": provision, "wipe": wipe,
     "status": lambda: print("running" if up() else "stopped")}[cmd]()
