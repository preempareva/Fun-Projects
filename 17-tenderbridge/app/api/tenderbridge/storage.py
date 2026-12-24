"""Where uploaded files live. Local folder now; an S3 version only needs put/get."""
import hashlib
import os
import secrets
from pathlib import Path

from .config import settings


def _root() -> Path:
    root = Path(settings().storage_dir)
    if not root.is_absolute():
        root = (Path(__file__).resolve().parent.parent / root).resolve()
    root.mkdir(parents=True, exist_ok=True)
    return root


def put(company_id: int, data: bytes, suffix: str) -> str:
    """Returns a storage key. Keys are random, so a guessed name finds nothing. Files are never overwritten."""
    safe = "".join(c for c in suffix.lower() if c.isalnum())[:8]
    key = f"{int(company_id)}/{secrets.token_hex(16)}.{safe or 'bin'}"
    path = _root() / key
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "xb") as f:
        f.write(data)
    return key


def get(key: str) -> bytes:
    root = _root()
    path = (root / key).resolve()
    if root not in path.parents:
        raise FileNotFoundError(key)
    return path.read_bytes()


def digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def delete_all_for_tests() -> None:
    root = _root()
    for p in sorted(root.rglob("*"), reverse=True):
        p.unlink() if p.is_file() else os.rmdir(p)
