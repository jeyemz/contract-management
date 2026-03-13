# SprintHR – Contract Renewal Management

SprintHR is a contract renewal management system: contracts, employee/signatory approval, digital signatures, and AI-assisted term changes.

## Project structure

| Folder / file   | Purpose |
|-----------------|--------|
| **backend/**    | Python API (Flask, MySQL, PDF, OpenAI, email). Run: `python backend/app.py` or `npm run server`. |
| **frontend/**   | React + Vite + Tailwind. Run: `npm run dev` (from root). |
| **database/**   | Database notes; schema/seed live in backend. |
| **docker/**     | Dockerfiles for API and Web. Use root `docker-compose.yml` to run all services. |
| **.env.example**| Copy to `.env` and set MySQL, optional OpenAI and SMTP. |

## Run locally

**Prerequisites:** Node.js, Python 3.12+, MySQL (or use Docker for MySQL only).

1. **Install frontend deps:** `npm install`
2. **Backend (optional):** `pip install -r backend/requirements.txt`
3. **Env:** Copy `.env.example` to `.env` and set at least:
   - `MYSQL_HOST`, `MYSQL_PORT`, `MYSQL_USER`, `MYSQL_PASSWORD`, `MYSQL_DATABASE`
   - Optional: `OPENAI_API_KEY` (contract modification AI), `SMTP_*` (emails)
4. **Start MySQL** (e.g. `docker-compose up mysql` or local MySQL).
5. **Start API:** `npm run server` (runs backend; applies DB init + seed on first start).
6. **Start frontend:** `npm run dev` → http://localhost:3000

- **DB only:** `npm run db:init` then `npm run db:seed` (or `npm run db:setup`).

## Run with Docker

From project root:

```bash
docker-compose up --build
```

- Frontend: **http://localhost:3000**
- API: **http://localhost:4000** (health: `/api/health`)

**Live code updates:** When you run with Docker, the `frontend/` and `backend/` folders are mounted into the containers. Edit code on your machine and see changes without restarting: the frontend uses Vite HMR (instant updates in the browser), and the API auto-restarts when you change Python files.

**Data persistence:** All your changes (contracts, approvals, signatures) are stored in MySQL. The DB lives in a Docker volume (`mysql_data`), so data survives closing Docker, Cursor, and your PC. On each API startup we only apply schema changes (no wipe). Seed (sample data) runs **only when the database is empty** (first run). To avoid deleting the DB volume, do **not** use `docker-compose down -v` unless you want to reset everything.

## Scripts (root package.json)

| Script       | Command |
|-------------|---------|
| `npm run dev`   | Start frontend (Vite) on port 3000 |
| `npm run build` | Build frontend for production |
| `npm run server`| Start Python API on port 4000 |
| `npm run db:init` | Run DB schema (backend) |
| `npm run db:seed` | Run DB seed (backend) |
| `npm run db:setup` | init + seed |

## Optional: Contract modification AI (OpenAI)

Set `OPENAI_API_KEY` in `.env` (or in Docker env). The AI chat on the Contract Modification page uses it. Do not commit real keys; use [.env.example](.env.example) as a template.
