# SprintHR – Code layout

Quick reference for where to find and change things.

```
sprinthr/
├── backend/                 # Python API
│   ├── app.py               # Flask app, all REST routes, CORS, /api/*, /files/*
│   ├── db.py                # MySQL connection, get_db(), ensure_database_exists()
│   ├── init_db.py           # Schema (tables + ALTERs), run on deploy or via npm run db:init
│   ├── seed_db.py           # Sample data + static PDFs under backend/files/
│   ├── pdf_contract.py      # Build contract PDF (ReportLab, signatures)
│   ├── requirements.txt    # Flask, PyMySQL, python-dotenv, openai, reportlab
│   └── README.md
│
├── frontend/                # React + Vite + Tailwind
│   ├── src/
│   │   ├── App.tsx          # All views and UI (login, dashboard, contracts, approval, etc.)
│   │   ├── main.tsx         # Entry
│   │   └── index.css        # Global styles
│   ├── index.html
│   ├── vite.config.ts      # Vite config, proxy /api and /files to API
│   ├── tsconfig.json
│   └── package.json        # Used by Docker web build
│
├── database/
│   └── README.md           # DB notes; schema/seed are in backend
│
├── docker/
│   ├── Dockerfile.api      # Python API image
│   └── Dockerfile.web     # Node + Vite frontend image
│
├── docker-compose.yml     # mysql + api + web
├── package.json           # Root scripts: dev, build, server, db:*
├── .env.example           # Env template (MySQL, OpenAI, SMTP)
├── .env                   # Local env (do not commit)
├── .gitignore
├── .dockerignore
├── README.md
└── STRUCTURE.md           # This file
```

## Where to change what

| What you want to do              | Where to look / change              |
|----------------------------------|-------------------------------------|
| API routes, logic, PDF, email    | `backend/app.py`                    |
| DB schema or migrations          | `backend/init_db.py`                |
| Sample data / seed               | `backend/seed_db.py`                |
| Contract PDF layout / signatures | `backend/pdf_contract.py`           |
| DB connection / config          | `backend/db.py`                     |
| UI, pages, components            | `frontend/src/App.tsx`             |
| Frontend build / dev server      | `frontend/vite.config.ts`          |
| Run everything in containers    | `docker-compose.yml`, `docker/`     |
