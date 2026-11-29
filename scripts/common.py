"""Shared helpers for the smoke scripts: logs in with ADMIN_EMAIL / ADMIN_PASSWORD from the project .env."""
from pathlib import Path

import requests

API = "http://localhost:3001/api"


def env() -> dict:
    out = {}
    for line in (Path(__file__).resolve().parent.parent / ".env").read_text(encoding="utf-8").splitlines():
        if "=" in line and not line.lstrip().startswith("#"):
            k, v = line.split("=", 1)
            out[k.strip()] = v.strip()
    return out


def session() -> requests.Session:
    e = env()
    r = requests.post(f"{API}/auth/login", json={"email": e["ADMIN_EMAIL"], "password": e["ADMIN_PASSWORD"]})
    r.raise_for_status()
    s = requests.Session()
    s.headers["Authorization"] = f"Bearer {r.json()['accessToken']}"
    return s
