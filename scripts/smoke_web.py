"""Web (Next.js) end-to-end through the same-origin proxy: cookie login, upload, status, preview image, correction.
Usage: python scripts/smoke_web.py"""
import sys
import time
import uuid

import fitz
import requests

from common import env

WEB = "http://localhost:3000"
ok = True


def check(name, cond, detail=""):
    global ok
    ok &= bool(cond)
    print(f"  {'PASS' if cond else 'FAIL'}  {name} {detail}")


s = requests.Session()
check("pages redirect to login without session", s.get(f"{WEB}/documents", allow_redirects=False).status_code in (302, 307))
check("proxy rejects without session", s.get(f"{WEB}/api/backend/documents").status_code == 401)
check("wrong password rejected", s.post(f"{WEB}/api/session", json={"email": env()["ADMIN_EMAIL"], "password": "x"}).status_code == 401)

r = s.post(f"{WEB}/api/session", json={"email": env()["ADMIN_EMAIL"], "password": env()["ADMIN_PASSWORD"]})
cookie = r.headers.get("set-cookie", "")
check("login sets httpOnly SameSite=Strict cookie", r.ok and "HttpOnly" in cookie and "SameSite=strict" in cookie.replace("Strict", "strict"))
check("token not in response body", "accessToken" not in r.text)
check("dashboard page loads", s.get(f"{WEB}/").status_code == 200)

tag = uuid.uuid4().hex[:5].upper()
doc = fitz.open()
page = doc.new_page()
for i, line in enumerate(["Web Test Supplier", "TAX INVOICE", f"Invoice No: WEB-{tag}", "Date: 25/11/2026",
                          "Consulting   1   500.00   500.00", "Subtotal: 500.00", "VAT: 50.00", "Total: Tk 560.00"]):
    page.insert_text((60, 70 + i * 20), line, fontsize=11)
up = s.post(f"{WEB}/api/backend/documents", files=[("files", ("web.pdf", doc.tobytes()))])
check("upload through proxy (multipart stream)", up.ok, up.text[:120])
doc_id = up.json()["results"][0]["documentId"]

t0 = time.time()
while (st := s.get(f"{WEB}/api/backend/documents/{doc_id}").json()["status"]) in ("queued", "processing") and time.time() - t0 < 180:
    time.sleep(2)
check("processed", st in ("completed", "needs_review"), st)

inv = s.get(f"{WEB}/api/backend/documents/{doc_id}/invoices").json()[0]
check("total mismatch detected (500 + 50 != 560)", any(i["rule"] == "total_mismatch" for i in inv["issues"]))
img = s.get(f"{WEB}/api/backend/documents/{doc_id}/pages/1/image")
check("page preview image", img.ok and img.headers.get("content-type") == "image/png" and img.content[:4] == b"\x89PNG")
check("missing page -> 404", s.get(f"{WEB}/api/backend/documents/{doc_id}/pages/9/image").status_code == 404)
check("invoice page loads", s.get(f"{WEB}/invoices/{inv['id']}").status_code == 200)

fixed = s.patch(f"{WEB}/api/backend/invoices/{inv['id']}", json={"total": "550.00"}).json()
check("correction via proxy fixes status", fixed["status"] == "completed", str([i["rule"] for i in fixed["issues"] if not i["resolvedAt"]]))

s.delete(f"{WEB}/api/session")
check("logout clears session", s.get(f"{WEB}/api/backend/documents").status_code == 401)
print("\nRESULT:", "PASS" if ok else "FAIL")
sys.exit(0 if ok else 1)
