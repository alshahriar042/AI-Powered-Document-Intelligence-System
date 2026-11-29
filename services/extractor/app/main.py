from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel, Field

from . import extract
from .extract import ExtractionError

UPLOAD_DIR = Path("/data/uploads").resolve()
KINDS = {"pdf", "image", "xlsx", "xls", "csv"}

app = FastAPI(title="docintel extractor")


class Req(BaseModel):
    file: str  # file name inside UPLOAD_DIR
    kind: str
    page_from: int = Field(1, ge=1)
    page_to: int = Field(25, ge=1)


def _resolve(name: str) -> Path:
    path = (UPLOAD_DIR / name).resolve()
    if path.parent != UPLOAD_DIR:  # no path traversal
        raise HTTPException(400, "invalid file name")
    if not path.is_file():
        raise HTTPException(404, "file not found")
    return path


@app.exception_handler(ExtractionError)
def _extraction_error(_, e: ExtractionError):
    return JSONResponse(status_code=422, content={"code": e.code, "message": e.message})


@app.get("/health")
def health():
    return {"ok": True}


@app.post("/inspect")
def inspect(req: Req):
    if req.kind not in KINDS:
        raise HTTPException(400, "unsupported kind")
    return extract.inspect(_resolve(req.file), req.kind)


@app.post("/render")
def render(req: Req):
    if req.kind not in ("pdf", "image"):
        raise HTTPException(400, "no preview for this kind")
    return Response(content=extract.render_page(_resolve(req.file), req.kind, req.page_from), media_type="image/png")


@app.post("/extract")
def run(req: Req):
    path = _resolve(req.file)
    if req.kind == "pdf":
        return {"pages": extract.extract_pdf(path, req.page_from, req.page_to)}
    if req.kind == "image":
        return {"pages": extract.extract_image(path)}
    if req.kind in ("xlsx", "xls", "csv"):
        return {"sheets": extract.extract_sheets(path, req.kind)}
    raise HTTPException(400, "unsupported kind")
