# SprintHR API (Python)

The backend is implemented in **Python** (Flask, PyMySQL, ReportLab, OpenAI).

## Run locally

1. **MySQL** must be running (e.g. `docker-compose up mysql` or local MySQL).
2. Create `.env` in the project root with at least:
   - `MYSQL_HOST`, `MYSQL_PORT`, `MYSQL_USER`, `MYSQL_PASSWORD`, `MYSQL_DATABASE`
   - Optional: `OPENAI_API_KEY`, `SMTP_*` for AI chat and email.
3. Install dependencies and start the API:

   ```bash
   pip install -r backend/requirements.txt
   python backend/app.py
   ```

   Or from project root: `npm run server` (runs `python backend/app.py`).

On startup, the API runs DB init and seed unless `SKIP_AUTO_SEED=1`.

## Run with Docker

From project root:

```bash
docker-compose up --build
```

The `api` service uses `Dockerfile.api` (Python 3.12) and runs `python backend/app.py`.

## Modules

- **app.py** – Flask app, all REST routes, CORS, init/seed on startup.
- **db.py** – MySQL connection and `get_db()` context manager.
- **init_db.py** – Schema creation and migrations (run standalone or on startup).
- **seed_db.py** – Sample users, contracts, versions; generates static PDFs under `backend/files/`.
- **pdf_contract.py** – Live contract PDF generation (signatures, employee block).
- **requirements.txt** – Flask, PyMySQL, python-dotenv, openai, reportlab.
