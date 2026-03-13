# Database (MySQL)

SprintHR uses **MySQL 8** for persistence.

- **Schema and seed** are applied by the backend on startup (see `backend/init_db.py` and `backend/seed_db.py`).
- **Connection** is configured via env: `MYSQL_HOST`, `MYSQL_PORT`, `MYSQL_USER`, `MYSQL_PASSWORD`, `MYSQL_DATABASE`.

To run MySQL only (e.g. for local dev):

```bash
docker-compose up mysql
```

Then run the API locally: `npm run server` or `python backend/app.py`.
