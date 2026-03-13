# Docker – SprintHR

Images and compose are configured for the **backend/** and **frontend/** layout.

## Files

| File | Purpose |
|------|--------|
| **Dockerfile.api** | Python 3.12 image; copies `backend/`, runs `python backend/app.py`. |
| **Dockerfile.web** | Node 22 image; copies `frontend/`, runs Vite dev server. |

## Usage

From **project root** (parent of `docker/`):

```bash
docker-compose up --build
```

- Compose uses `context: .` and `dockerfile: docker/Dockerfile.api` / `docker/Dockerfile.web`.
- **mysql** – database (port 3306 internal).
- **api** – backend on **http://localhost:4000** (init + seed on startup).
- **web** – frontend on **http://localhost:3000**; Vite proxies `/api` and `/files` to `http://api:4000`.

Ensure `.env` exists at project root (see `.env.example`). It is not copied into images; `env_file: .env` is used at runtime.
