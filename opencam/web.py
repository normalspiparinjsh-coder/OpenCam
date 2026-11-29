"""FastAPI web UI: live grid (MJPEG), status API, recordings list."""
from __future__ import annotations

import asyncio
from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse, HTMLResponse, StreamingResponse

STATIC = Path(__file__).parent / "static"


def create_app(workers: dict, rec_dir: Path, info: dict) -> FastAPI:
    app = FastAPI(title="OpenCam")

    @app.get("/", response_class=HTMLResponse)
    def index():
        return (STATIC / "index.html").read_text()

    @app.get("/api/status")
    def status():
        return {"info": info, "cameras": [w.status() for w in workers.values()]}

    @app.get("/stream/{cam_id}")
    async def stream(cam_id: str):
        w = workers.get(cam_id)
        if not w:
            raise HTTPException(404)

        async def gen():
            while True:
                jpg = w.render()
                if jpg:
                    yield (b"--frame\r\nContent-Type: image/jpeg\r\n\r\n" + jpg + b"\r\n")
                await asyncio.sleep(0.1)

        return StreamingResponse(gen(), media_type="multipart/x-mixed-replace; boundary=frame")

    @app.get("/api/recordings")
    def recordings():
        out = []
        for f in sorted(rec_dir.glob("*/*.mp4"), reverse=True)[:200]:
            out.append({"camera": f.parent.name, "file": f.name,
                        "size_mb": round(f.stat().st_size / 1e6, 1)})
        return out

    @app.get("/recordings/{cam_id}/{name}")
    def recording(cam_id: str, name: str):
        f = (rec_dir / cam_id / name).resolve()
        if rec_dir.resolve() not in f.parents or not f.exists():
            raise HTTPException(404)
        return FileResponse(f, media_type="video/mp4")

    return app
