# Weekly Meal Selector (Render Ready)

A web app for company meal planning with shared data:
- Admin creates available meals for each day of the week
- Workers enter their names and choose meals for the week
- Admin dashboard compiles total meal counts

## Tech
- HTML
- CSS
- JavaScript (frontend)
- Node.js + Express (backend API)
- SQLite (shared database)

## Run locally
1. Install dependencies:
   - `npm install`
2. Start the app:
   - `npm start`
3. Open:
   - Worker page: `http://localhost:3000`
   - Admin page: `http://localhost:3000/admin.html`

### Windows PowerShell note
If PowerShell blocks `npm` with an execution policy error, use one of these options:
- Use `npm.cmd install` and `npm.cmd start`
- Or run this once in the current terminal session, then use normal npm commands:
  - `Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass`

## Deploy to Render
1. Push this project to GitHub.
2. In Render, click **New +** then **Blueprint**.
3. Select your repository.
4. Set a strong value for `ADMIN_TOKEN` in the Render environment variables.
5. Render reads `render.yaml` and creates the web service with a persistent disk.
6. Wait for deploy to finish, then open the Render URL.

## Upload to GitHub
1. Install Git on your machine if it is not already installed.
2. Open a terminal in this folder.
3. Run:
   - `git init`
   - `git add .`
   - `git commit -m "Initial meal selector app"`
4. Create a new empty repository on GitHub.
5. Add the GitHub remote and push your branch.

Example:
```bash
git remote add origin https://github.com/YOUR_USERNAME/YOUR_REPO.git
git branch -M main
git push -u origin main
```

## Admin access
- Open the admin page at `/admin.html`.
- Enter `ADMIN_TOKEN` to unlock admin setup and dashboard actions.
- Admin token is stored in browser session storage only.

## API overview
- `GET /api/health`: health check
- `GET /api/worker-state`: worker-safe state (week + meals)
- `POST /api/submissions`: worker submission (rate limited)
- `GET /api/state`: full state (admin token required)
- `PUT /api/admin/meals`: update meals (admin token required)
- `DELETE /api/submissions`: clear submissions (admin token required)
- `POST /api/import`: import full data (admin token required)

## Production hardening included
- Admin API token protection
- Input normalization and length limits
- Invalid meal rejection on worker submit
- Name-based submission upsert (one active submission per worker)
- Rate limiting on submission endpoint
- Security middleware: Helmet + compression
- SQLite WAL mode, busy timeout, and indexes
- Graceful shutdown handling
## Important data note
This version stores data in SQLite at `DB_PATH` (configured in `render.yaml` as `/var/data/meal-selector.db`).
- All users on the deployed link share the same meal data.
- Persistent disk keeps data across restarts/deploys.

## Access pattern
- Share `index.html` link with workers.
- Keep `admin.html` link for admin use only.
