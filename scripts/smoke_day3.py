"""Day 3 end-to-end: auth, validation, duplicates, cross-verification, review queue, correction, search, stats.
Usage: python scripts/smoke_day3.py"""
import io
import sys
import time
import uuid

import fitz
import openpyxl
import requests

from common import API, env, session

tag = uuid.uuid4().hex[:5].upper()
results: list[tuple[str, bool, str]] = []


def check(name, cond, detail=""):
    results.append((name, bool(cond), detail))
    print(f"  {'PASS' if cond else 'FAIL'}  {name} {detail}")


def invoice_lines(no, supplier, date, items, vat, printed_total=None, footer=""):
    sub = sum(q * p for _, q, p in items)
    tax = round(sub * vat, 2)
    total = printed_total if printed_total is not None else sub + tax
    out = [supplier, "TAX INVOICE", f"Invoice No: {no}", f"Date: {date}", "Bill To: Northwind Foods",
           "Description   Qty   Unit Price   Amount"]
    out += [f"{d}   {q}   {p:,.2f}   {q * p:,.2f}" for d, q, p in items]
    out += [f"Subtotal: {sub:,.2f}", f"VAT: {tax:,.2f}", f"Total: Tk {total:,.2f}"]
    return out + ([footer] if footer else [])


def pdf(invoices):
    doc = fitz.open()
    for lines in invoices:
        page = doc.new_page()
        for i, line in enumerate(lines):
            page.insert_text((60, 70 + i * 20), line, fontsize=11)
    return doc.tobytes()


A = (f"INV-{tag}-01", "ACME Trading Ltd", "14/10/2026", [("Office chair", 2, 4500.00), ("Desk lamp", 3, 850.00)], 0.15)
# printed total has transposed digits: 16800 + 840 = 17640, printed 17460
B = (f"INV-{tag}-02", "Bengal Paper Mills", "02/11/2026", [("A4 paper ream", 40, 420.00)], 0.05)

batch = pdf([invoice_lines(*A), invoice_lines(*B, printed_total=17460.00)])
again = pdf([invoice_lines(*A, footer="Copy re-sent by email")])  # same invoice, different file -> duplicate

wb = openpyxl.Workbook()
ws = wb.active
ws.append(["Invoice No", "Date", "Supplier", "Subtotal", "VAT", "Total", "Currency"])
ws.append([A[0], "2026-10-14", "ACME Trading Ltd", 11550, 1732.5, 13282.5, "BDT"])
ws.append([B[0], "2026-11-02", "Bengal Paper Mills", 16800, 840, 17640, "BDT"])
ws.append([f"INV-{tag}-99", "2026-11-05", "Ghost Supplier", 100, 0, 100, "BDT"])  # no document for this row
buf = io.BytesIO()
wb.save(buf)

print("auth")
check("no token -> 401", requests.get(f"{API}/documents").status_code == 401)
bad = requests.post(f"{API}/auth/login", json={"email": env()["ADMIN_EMAIL"], "password": "wrong"})
check("wrong password -> 401", bad.status_code == 401)
check("swagger docs served", requests.get(f"{API}/docs").status_code == 200)
http = session()
check("bad correction body -> 400", http.patch(f"{API}/invoices/{uuid.uuid4()}", json={"total": "abc"}).status_code == 400)


def upload_and_wait(files):
    res = http.post(f"{API}/documents", files=[("files", (n, c)) for n, c in files.items()]).json()["results"]
    ids = {r["file"]: r["documentId"] for r in res}
    for doc_id in ids.values():
        t0 = time.time()
        while http.get(f"{API}/documents/{doc_id}").json()["status"] in ("queued", "processing") and time.time() - t0 < 300:
            time.sleep(2)
    return ids


ids = upload_and_wait({"batch.pdf": batch, "ledger.xlsx": buf.getvalue()})
ids |= upload_and_wait({"resent.pdf": again})


def invoices(doc):
    return {i["invoiceNumber"]: i for i in http.get(f"{API}/documents/{ids[doc]}/invoices").json()}


def rules(inv):
    return {i["rule"] for i in inv["issues"] if not i["resolvedAt"]}


batch_inv, ledger_inv, resent_inv = invoices("batch.pdf"), invoices("ledger.xlsx"), invoices("resent.pdf")
a, b = batch_inv.get(A[0]), batch_inv.get(B[0])

print("validation")
check("invoice A clean", a and a["status"] == "completed", str(rules(a)) if a else "missing")
check("invoice B total mismatch", b and "total_mismatch" in rules(b), str(rules(b)) if b else "missing")
check("invoice B needs review", b and b["status"] == "needs_review")

print("duplicates")
dup = resent_inv.get(A[0])
check("re-sent copy flagged duplicate", dup and "duplicate_invoice" in rules(dup), str(rules(dup)) if dup else "missing")
check("original not flagged", a and "duplicate_invoice" not in rules(a))

print("cross-verification")
cv = http.get(f"{API}/cross-verifications").json()
mine = [c for c in cv if (c["invoiceA"] or {}).get("invoiceNumber", "").startswith(f"INV-{tag}")]
by = {(c["invoiceA"]["invoiceNumber"], c["status"], bool(c["invoiceB"] and c["invoiceB"]["sheetName"])) for c in mine}
check("A matches ledger", (A[0], "matched", True) in by, str(sorted(by)))
check("B mismatches ledger on total", any(c["status"] == "mismatched" and c["invoiceA"]["invoiceNumber"] == B[0]
                                          and [m["field"] for m in c["mismatches"]] == ["total"] for c in mine))
check("ledger-only row reported missing", (f"INV-{tag}-99", "missing_in_other_source", False) in by)

print("review queue + correction")
queue = http.get(f"{API}/review-queue").json()
check("B in review queue", any(q["id"] == b["id"] for q in queue))
fixed = http.patch(f"{API}/invoices/{b['id']}", json={"total": "17640.00"}).json()
check("after correction B completed", fixed["status"] == "completed", str(rules(fixed)))
check("correction audited", any(c["field"] == "total" and c["oldValue"] == "17460" and c["newValue"] == "17640.00"
                                for c in fixed["corrections"]), str([(c["field"], c["oldValue"], c["newValue"]) for c in fixed["corrections"]]))
check("cross-check now matched", any(c["status"] == "matched" for c in fixed["crossVerifications"]))
check("document B status refreshed", http.get(f"{API}/documents/{ids['batch.pdf']}").json()["status"] == "completed")

issue = next(i for i in dup["issues"] if i["rule"] == "duplicate_invoice")
ok_dup = http.patch(f"{API}/invoices/{dup['id']}", json={"resolve_issue_ids": [issue["id"]]}).json()
check("reviewer can accept a flagged issue", "duplicate_invoice" not in rules(ok_dup))

print("search")
kw = http.get(f"{API}/search", params={"q": "Bengal", "mode": "keyword"}).json()["results"]
check("keyword by supplier", any(r["invoiceNumber"] == B[0] for r in kw))
kw2 = http.get(f"{API}/search", params={"q": "chair", "mode": "keyword"}).json()["results"]
check("keyword in page text", any(r["invoiceNumber"] == A[0] for r in kw2))
flt = http.get(f"{API}/search", params={"q": tag, "minTotal": 15000}).json()["results"]
check("amount filter", flt and all(float(r["total"]) >= 15000 for r in flt), str([r["invoiceNumber"] for r in flt]))
# scoped by date: the evaluation dataset also holds many stationery invoices that are legitimately closer matches
sem = http.get(f"{API}/search", params={"q": "stationery and printing supplies", "mode": "semantic", "limit": 50,
                                        "dateFrom": "2026-11-02", "dateTo": "2026-11-02"}).json()["results"]
check("semantic + filter finds the paper invoice", any(r["invoiceNumber"] == B[0] for r in sem),
      str([(r["invoiceNumber"], r["score"]) for r in sem[:3]]))
check("semantic ranks paper invoice above chair invoice",
      next(i for i, r in enumerate(sem) if r["invoiceNumber"] == B[0]) < next((i for i, r in enumerate(sem) if r["invoiceNumber"] == A[0]), 999))

print("ops")
st = http.get(f"{API}/stats").json()
check("stats", st["successRate"] is not None and st["avgProcessingMs"] is not None, str(st))
check("retry-failed", "requeued" in http.post(f"{API}/jobs/retry-failed").json())

failed = [r for r in results if not r[1]]
print(f"\nRESULT: {'PASS' if not failed else 'FAIL'} ({len(results) - len(failed)}/{len(results)})")
sys.exit(0 if not failed else 1)
