"""Regression checks for the code-review fixes (document types, search). Usage: python scripts/smoke_review_fixes.py"""
import io
import sys
import time
import uuid

import fitz
from PIL import Image

from common import API, session

http = session()
tag = uuid.uuid4().hex[:6].upper()
PRICE = 100 + uuid.uuid4().int % 9000 / 10  # 100.0 .. 999.9, one decimal so 5% VAT stays exact to the cent
ok = True


def check(name, cond, detail=""):
    global ok
    ok &= bool(cond)
    print(f"  {'PASS' if cond else 'FAIL'}  {name} {detail}")


def pdf(pages):
    doc = fitz.open()
    for lines in pages:
        p = doc.new_page()
        for i, l in enumerate(lines):
            p.insert_text((60, 70 + i * 20), l, fontsize=11)
    return doc.tobytes()


def blank_scan():  # a scanned page with nothing readable on it
    buf = io.BytesIO()
    Image.new("RGB", (1200, 1600), "white").save(buf, "PNG")
    doc = fitz.open()
    page = doc.new_page()
    page.insert_image(page.rect, stream=buf.getvalue())
    return doc.tobytes()


files = {
    f"blank_scan_{tag}.pdf": blank_scan(),
    f"unmapped_{tag}.csv": f"Ref;Amt\nX-{tag};100\n".encode(),
    f"multipage_named_{tag}.pdf": pdf([[f"Page {i} of a long report about logistics"] for i in range(1, 6)]),
    # a unique amount per run: an identical number-less receipt would (correctly) be flagged as a duplicate
    f"receipt_like_{tag}.pdf": pdf([["Daily Fresh Grocery", "CASH RECEIPT", "Date: 24/11/2026",
                                     f"Eggs (12)  x1  {PRICE:.2f}", f"Subtotal: {PRICE:.2f}", f"VAT 5%: {PRICE * 0.05:.2f}",
                                     f"TOTAL PAID: Tk {PRICE * 1.05:.2f}"]]),
    f"fail_{tag}.pdf": b"%PDF-1.7 broken " + tag.encode(),
}
res = {r["file"]: r["documentId"] for r in http.post(f"{API}/documents", files=[("files", (n, c)) for n, c in files.items()]).json()["results"]}
t0 = time.time()
while time.time() - t0 < 300:
    st = {d["id"]: d for d in http.get(f"{API}/documents", params={"take": 200}).json()}
    if all(st[i]["status"] not in ("queued", "processing") for i in res.values()):
        break
    time.sleep(3)
doc = lambda name: st[res[name]]  # noqa: E731

print("fix 1: nothing to classify must go to review, not 'completed as other'")
d = doc(f"blank_scan_{tag}.pdf")
check("blank scan -> needs_review, type unset", d["status"] == "needs_review" and d["detectedType"] is None, f"{d['status']} {d['detectedType']}")
d = doc(f"unmapped_{tag}.csv")
check("unmappable CSV -> needs_review, type unset", d["status"] == "needs_review" and d["detectedType"] is None, f"{d['status']} {d['detectedType']}")

print("fix 3: document search accepts every status")
r = http.get(f"{API}/search", params={"scope": "documents", "status": "failed", "q": tag})
check("status=failed -> 200 and finds the failed file", r.ok and any(h["documentId"] == res[f"fail_{tag}.pdf"] for h in r.json()["results"]), str(r.status_code))
r = http.get(f"{API}/search", params={"status": "failed"})
check("records scope rejects status=failed with 400", r.status_code == 400)

print("fix 4: file-name match is one row per document, incl. documents without pages")
hits = http.get(f"{API}/search", params={"scope": "documents", "q": f"multipage_named_{tag}"}).json()["results"]
check("5-page file found once by name", sum(h["documentId"] == res[f"multipage_named_{tag}.pdf"] for h in hits) == 1, str(len(hits)))
hits = http.get(f"{API}/search", params={"scope": "documents", "q": f"fail_{tag}"}).json()["results"]
check("failed file (no pages) found by name", any(h["documentId"] == res[f"fail_{tag}.pdf"] for h in hits))

print("fix 10: % and _ are literal")
hits = http.get(f"{API}/search", params={"scope": "documents", "q": "%"}).json()["results"]
check("'%' does not match every file name", not any(h["pageNo"] is None and h["snippet"] is None for h in hits), str(len(hits)))

print("fix 5: record type can be corrected; receipts need no number")
recs = http.get(f"{API}/documents/{res[f'receipt_like_{tag}.pdf']}/invoices").json()
check("receipt-like file -> receipt record", recs and recs[0]["documentType"] == "receipt", recs[0]["documentType"] if recs else "none")
if recs:
    r = recs[0]
    as_inv = http.patch(f"{API}/invoices/{r['id']}", json={"document_type": "invoice"}).json()
    check("as invoice: missing number is an error", any(i["rule"] == "required_field" and i["field"] == "invoice_number" and not i["resolvedAt"] for i in as_inv["issues"]))
    back = http.patch(f"{API}/invoices/{r['id']}", json={"document_type": "receipt"}).json()
    check("back to receipt: no number error, completed", back["status"] == "completed"
          and not any(i["rule"] == "required_field" and not i["resolvedAt"] for i in back["issues"]), back["status"])
    check("type changes audited", sum(c["field"] == "document_type" for c in back["corrections"]) == 2)

print("\nRESULT:", "PASS" if ok else "FAIL")
sys.exit(0 if ok else 1)
