"""Evaluate the running system against the labeled dataset (eval/generate.py) and report measured metrics.

Usage: python eval/run.py            -> eval/results/results.json + docs/EVALUATION.md
Upload order matters and mirrors real use: originals first, then re-sent duplicates and the ledgers.
"""
import json
import re
import statistics
import sys
import time
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))
from common import API, session  # noqa: E402

DATASET = ROOT / "eval" / "dataset"
FIELDS = ["invoice_number", "invoice_date", "supplier_name", "customer_name", "subtotal", "tax", "total", "currency"]
API_FIELD = {"invoice_number": "invoiceNumber", "invoice_date": "invoiceDate", "supplier_name": "supplier",
             "customer_name": "customer", "subtotal": "subtotal", "tax": "tax", "total": "total", "currency": "currency"}
LATER = ("duplicate", "xlsx", "csv")  # uploaded in a second wave
BLOCKING = ("error", "review")

http = session()


def norm(field, v):
    if v is None or v == "":
        return None
    if field in ("subtotal", "tax", "total"):
        return round(float(v), 2)
    if field == "invoice_date":
        return str(v)[:10]
    return re.sub(r"\s+", " ", str(v)).strip().lower()


def upload(names):
    files = [("files", (n, (DATASET / "files" / n).read_bytes())) for n in names]
    out = {}
    for r in http.post(f"{API}/documents", files=files).json()["results"]:
        out[r["file"]] = r
    return out


def wait(doc_ids, timeout=1800):
    t0 = time.time()
    pending = set(doc_ids)
    while pending and time.time() - t0 < timeout:
        # one list call per poll (per-document polling would hit the API rate limit)
        status = {d["id"]: d["status"] for d in http.get(f"{API}/documents", params={"take": 200}).json()}
        pending = {d for d in pending if status.get(d) in ("queued", "processing")}
        time.sleep(5)
    return pending


def doc_ms(doc):
    """Processing time of the latest run: last extract start -> last successful stage."""
    ev = doc["events"]
    start = [e["createdAt"] for e in ev if e["stage"] == "extract" and e["status"] == "started"]
    end = [e["createdAt"] for e in ev if e["status"] == "succeeded"]
    if not start or not end:
        return None
    p = lambda s: datetime.fromisoformat(s.replace("Z", "+00:00"))  # noqa: E731
    return (p(max(end)) - p(max(start))).total_seconds() * 1000


def match(truths, extracted):
    """Pair each labeled invoice with an extracted one: same number, else same total."""
    pairs, used = [], set()
    for t in truths:
        cand = [e for e in extracted if e["id"] not in used and t["invoice_number"]
                and norm("invoice_number", e["invoiceNumber"]) == norm("invoice_number", t["invoice_number"])]
        if not cand:
            cand = [e for e in extracted if e["id"] not in used and e["total"] is not None and t["total"] is not None
                    and round(float(e["total"]), 2) == round(float(t["total"]), 2)]
        e = cand[0] if cand else None
        if e:
            used.add(e["id"])
        pairs.append((t, e))
    extra = [e for e in extracted if e["id"] not in used]
    return pairs, extra


def main():
    labels = json.loads((DATASET / "labels.json").read_text(encoding="utf-8"))["files"]
    first = [n for n, v in labels.items() if v["kind"] not in LATER]
    second = [n for n, v in labels.items() if v["kind"] in LATER]

    if "--score-only" in sys.argv:  # re-score the last run without uploading again
        prev = json.loads((ROOT / "eval" / "results" / "results.json").read_text(encoding="utf-8"))
        wall, stuck = prev["wall_clock_s"], set()
        docs = sorted(http.get(f"{API}/documents", params={"take": 200}).json(), key=lambda d: d["createdAt"])
        results = {d["originalName"]: {"status": "accepted", "documentId": d["id"]} for d in docs}
        results["empty.csv"] = {"status": "rejected"}
    else:
        t0 = time.time()
        results = upload(first)
        stuck = wait([r["documentId"] for r in results.values() if r.get("documentId")])
        later = upload(second)
        stuck |= wait([r["documentId"] for r in later.values() if r.get("documentId")])
        wall = time.time() - t0
        results |= later

    field_ok, field_n = defaultdict(int), defaultdict(int)
    by_kind = defaultdict(lambda: {"ok": 0, "n": 0})
    line_ok = line_n = line_amount_ok = line_ok_ignoring_spaces = 0
    missed, extra_total = [], 0
    docs_ok = docs_expected_fail_ok = docs_valid = docs_bad = 0
    times = defaultdict(list)
    per_page = []
    issue_hit, issue_n = defaultdict(int), defaultdict(int)
    false_review, clean_n = [], 0
    errors = []
    type_ok = type_n = 0
    type_errors = []
    non_invoice_ok = non_invoice_n = 0
    doc_ids = {}

    for name, lab in labels.items():
        r = results.get(name, {})
        if lab["expect_failure"]:
            docs_bad += 1
            status = "rejected" if r.get("status") == "rejected" else None
            if r.get("documentId"):
                status = http.get(f"{API}/documents/{r['documentId']}").json()["status"]
            if status in ("failed", "rejected"):
                docs_expected_fail_ok += 1
            else:
                errors.append(f"{name}: expected failure, got {status}")
            continue

        docs_valid += 1
        if r.get("status") != "accepted":
            errors.append(f"{name}: upload {r.get('status')} {r.get('reason', '')}")
            missed += [(name, t["invoice_number"]) for t in lab["invoices"]]
            continue
        doc = http.get(f"{API}/documents/{r['documentId']}").json()
        doc_ids[name] = r["documentId"]
        type_n += 1
        type_ok += doc.get("detectedType") == lab["doc_type"]
        if doc.get("detectedType") != lab["doc_type"]:
            type_errors.append(f"{name}: expected {lab['doc_type']}, got {doc.get('detectedType')}")
        if lab["doc_type"] == "other":
            non_invoice_n += 1
            n_records = len(http.get(f"{API}/documents/{r['documentId']}/invoices").json())
            ok_other = n_records == 0 and doc["status"] == "completed"
            non_invoice_ok += ok_other
            if not ok_other:
                errors.append(f"{name}: non-invoice produced {n_records} record(s), status {doc['status']}")
        if doc["status"] in ("completed", "needs_review"):
            docs_ok += 1
            ms = doc_ms(doc)
            if ms is not None:
                times[lab["kind"]].append(ms)
                if doc["pageCount"]:
                    per_page.append(ms / doc["pageCount"])
        else:
            errors.append(f"{name}: {doc['status']} {doc.get('errorMessage')}")

        extracted = http.get(f"{API}/documents/{r['documentId']}/invoices").json()
        pairs, extra = match(lab["invoices"], extracted)
        extra_total += len(extra)
        for t, e in pairs:
            if e is None:
                missed.append((name, t["invoice_number"]))
            for f in FIELDS:
                ok = e is not None and norm(f, e[API_FIELD[f]]) == norm(f, t[f])
                field_n[f] += 1
                field_ok[f] += ok
                by_kind[lab["kind"]]["n"] += 1
                by_kind[lab["kind"]]["ok"] += ok
                if e is not None and not ok and len(errors) < 60:
                    errors.append(f"{name} {t['invoice_number']} {f}: expected {t[f]!r} got {e[API_FIELD[f]]!r}")
            for i, tl in enumerate(t["line_items"]):
                line_n += 1
                el = e["lineItems"][i] if e and i < len(e["lineItems"]) else None
                amount_ok = bool(el and el["amount"] is not None and round(float(el["amount"]), 2) == round(float(tl["amount"]), 2))
                desc_ok = bool(el and norm("d", el["description"]) == norm("d", tl["description"]))
                nospace = lambda s: re.sub(r"\s+", "", (s or "").lower())  # noqa: E731
                line_amount_ok += amount_ok
                line_ok += amount_ok and desc_ok
                line_ok_ignoring_spaces += amount_ok and bool(el and nospace(el["description"]) == nospace(tl["description"]))
            if e is None:
                continue
            open_rules = {i["rule"] for i in e["issues"] if not i["resolvedAt"]}
            for rule in t["expected_issues"]:
                issue_n[rule] += 1
                issue_hit[rule] += rule in open_rules
            if not t["expected_issues"]:
                clean_n += 1
                blocking = sorted({f"{i['rule']}:{i['field']}" for i in e["issues"] if not i["resolvedAt"] and i["severity"] in BLOCKING})
                if blocking:
                    false_review.append((name, t["invoice_number"], blocking))

    # document search: every non-invoice document must be findable by an exact phrase and by meaning
    search_checks = {
        "letter_office_relocation.pdf": ("KINGFISHER-RELOCATION", "notice that the head office is moving to a new address"),
        "meeting_minutes.png": ("OSPREY-MINUTES", "minutes of a planning meeting about budget and ERP"),
        "staff_directory.pdf": ("HERON-DIRECTORY", "list of employees with department and phone extension"),
    }
    search_hits = {"keyword": 0, "semantic_top3": 0, "n": 0}
    for name, (marker, question) in search_checks.items():
        if name not in doc_ids:
            continue
        search_hits["n"] += 1
        kw = http.get(f"{API}/search", params={"scope": "documents", "q": marker, "limit": 5}).json()["results"]
        search_hits["keyword"] += any(h["documentId"] == doc_ids[name] for h in kw)
        sem = http.get(f"{API}/search", params={"scope": "documents", "mode": "semantic", "q": question, "limit": 3}).json()["results"]
        hit = any(h["documentId"] == doc_ids[name] for h in sem)
        search_hits["semantic_top3"] += hit
        if not hit:
            errors.append(f"semantic document search missed {name}: top3 {[h['documentName'] for h in sem]}")

    n_total = sum(field_n.values())
    ok_total = sum(field_ok.values())
    all_times = [t for v in times.values() for t in v]
    report = {
        "run_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "dataset": {"files": len(labels), "invoices": sum(len(v["invoices"]) for v in labels.values())},
        "wall_clock_s": round(wall, 1),
        "not_finished": len(stuck),
        "field_accuracy_overall": ok_total / n_total if n_total else None,
        "field_accuracy": {f: field_ok[f] / field_n[f] for f in FIELDS},
        "accuracy_by_source": {k: v["ok"] / v["n"] for k, v in by_kind.items()},
        "line_items": {
            "count": line_n,
            "amount_correct": line_amount_ok / line_n,
            "exact_match": line_ok / line_n,
            "match_ignoring_spaces_in_description": line_ok_ignoring_spaces / line_n,
        },
        "invoices_missed": missed,
        "extra_invoices": extra_total,
        "document_type_accuracy": f"{type_ok}/{type_n}",
        "document_type_errors": type_errors,
        "non_invoice_documents_without_records": f"{non_invoice_ok}/{non_invoice_n}",
        "document_search": {"keyword": f"{search_hits['keyword']}/{search_hits['n']}",
                            "semantic_top3": f"{search_hits['semantic_top3']}/{search_hits['n']}"},
        "document_success_rate": docs_ok / docs_valid,
        "document_failure_rate": 1 - docs_ok / docs_valid,
        "bad_files_failed_cleanly": f"{docs_expected_fail_ok}/{docs_bad}",
        "processing_ms": {
            "mean_per_document": statistics.mean(all_times) if all_times else None,
            "median_per_document": statistics.median(all_times) if all_times else None,
            "mean_per_page": statistics.mean(per_page) if per_page else None,
            "mean_by_source": {k: statistics.mean(v) for k, v in times.items()},
        },
        "validation_detection": {r: f"{issue_hit[r]}/{issue_n[r]}" for r in issue_n},
        "clean_invoices_sent_to_review": f"{len(false_review)}/{clean_n}",
        "false_review_examples": false_review[:15],
        "errors": errors,
    }
    out = ROOT / "eval" / "results"
    out.mkdir(parents=True, exist_ok=True)
    (out / "results.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps({k: v for k, v in report.items() if k not in ("errors", "false_review_examples")}, indent=2))
    print(f"\n{len(errors)} error line(s); see eval/results/results.json")


if __name__ == "__main__":
    main()
