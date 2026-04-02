const fs = require("fs");
const path = require("path");
const express = require("express");
const compression = require("compression");
const helmet = require("helmet");
const sqlite3 = require("sqlite3").verbose();

const DAYS = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday"
];

const DEFAULT_WEEK_LABEL = "Current Week";
const DB_PATH = process.env.DB_PATH || path.join(__dirname, "data", "meal-selector.db");
const ADMIN_TOKEN = String(process.env.ADMIN_TOKEN || "").trim();
const MAX_WEEK_LABEL = 80;
const MAX_MEAL_NAME = 80;
const MAX_NAME = 80;
const MAX_MEALS_PER_DAY = 20;
const SUBMISSION_WINDOW_MS = 60 * 1000;
const MAX_SUBMISSIONS_PER_WINDOW = 8;

const submitHitsByIp = new Map();

fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });

const db = new sqlite3.Database(DB_PATH);
db.serialize(() => {
  db.run("PRAGMA foreign_keys = ON");
  db.run("PRAGMA journal_mode = WAL");
  db.run("PRAGMA busy_timeout = 5000");
  db.run(`
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    )
  `);
  db.run(`
    CREATE TABLE IF NOT EXISTS meals (
      day TEXT NOT NULL,
      name TEXT NOT NULL,
      UNIQUE(day, name)
    )
  `);
  db.run(`
    CREATE TABLE IF NOT EXISTS submissions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    )
  `);
  db.run(`
    CREATE TABLE IF NOT EXISTS submission_choices (
      submission_id INTEGER NOT NULL,
      day TEXT NOT NULL,
      meal TEXT NOT NULL,
      FOREIGN KEY(submission_id) REFERENCES submissions(id) ON DELETE CASCADE
    )
  `);
  db.run("CREATE INDEX IF NOT EXISTS idx_meals_day ON meals(day)");
  db.run("CREATE INDEX IF NOT EXISTS idx_submissions_created ON submissions(created_at)");
  db.run("CREATE UNIQUE INDEX IF NOT EXISTS idx_submissions_name_nocase ON submissions(name COLLATE NOCASE)");
  db.run(
    "INSERT OR IGNORE INTO settings (key, value) VALUES ('week_label', ?)",
    [DEFAULT_WEEK_LABEL]
  );
});

setInterval(() => {
  const now = Date.now();
  for (const [ip, bucket] of submitHitsByIp.entries()) {
    if (now - bucket.windowStart > SUBMISSION_WINDOW_MS) {
      submitHitsByIp.delete(ip);
    }
  }
}, SUBMISSION_WINDOW_MS).unref();

function run(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function onRun(error) {
      if (error) return reject(error);
      resolve(this);
    });
  });
}

function get(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.get(sql, params, (error, row) => {
      if (error) return reject(error);
      resolve(row);
    });
  });
}

function all(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (error, rows) => {
      if (error) return reject(error);
      resolve(rows);
    });
  });
}

function sanitizeText(value, maxLength) {
  return String(value || "").trim().slice(0, maxLength);
}

function normalizeMealList(rawMeals) {
  const unique = new Set();
  const out = [];

  for (const meal of rawMeals) {
    const cleaned = sanitizeText(meal, MAX_MEAL_NAME);
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (unique.has(key)) continue;
    unique.add(key);
    out.push(cleaned);
    if (out.length >= MAX_MEALS_PER_DAY) break;
  }

  return out;
}

function buildMealsLookup(mealsByDay) {
  const lookup = {};
  DAYS.forEach((day) => {
    lookup[day] = new Set((mealsByDay[day] || []).map((meal) => meal.toLowerCase()));
  });
  return lookup;
}

function validateSelections(name, selections, mealsLookup) {
  if (!name) {
    throw new Error("Worker name is required.");
  }

  let hasAtLeastOneSelection = false;

  for (const day of DAYS) {
    const meal = sanitizeText(selections?.[day], MAX_MEAL_NAME);
    if (!meal) continue;
    hasAtLeastOneSelection = true;

    if (!mealsLookup[day]?.has(meal.toLowerCase())) {
      throw new Error(`Invalid meal for ${day}. Please refresh and choose from available meals.`);
    }
  }

  if (!hasAtLeastOneSelection) {
    throw new Error("Select at least one meal before submitting.");
  }
}

function pickWorkerState(fullState) {
  return {
    weekLabel: fullState.weekLabel,
    mealsByDay: fullState.mealsByDay
  };
}

function requireAdmin(req, res, next) {
  if (!ADMIN_TOKEN) {
    return res.status(503).send("ADMIN_TOKEN is not configured on the server.");
  }

  const token = String(req.header("x-admin-token") || "").trim();
  if (!token || token !== ADMIN_TOKEN) {
    return res.status(401).send("Unauthorized admin access.");
  }

  next();
}

function submissionRateLimit(req, res, next) {
  const now = Date.now();
  const ip = String(req.ip || "unknown");
  const bucket = submitHitsByIp.get(ip) || { windowStart: now, count: 0 };

  if (now - bucket.windowStart > SUBMISSION_WINDOW_MS) {
    bucket.windowStart = now;
    bucket.count = 0;
  }

  bucket.count += 1;
  submitHitsByIp.set(ip, bucket);

  if (bucket.count > MAX_SUBMISSIONS_PER_WINDOW) {
    return res.status(429).send("Too many submissions. Please wait a minute and try again.");
  }

  next();
}

function normalizeIncomingState(input = {}) {
  const mealsByDay = {};

  DAYS.forEach((day) => {
    const rawMeals = Array.isArray(input.mealsByDay?.[day]) ? input.mealsByDay[day] : [];
    mealsByDay[day] = normalizeMealList(rawMeals);
  });

  const dedupedSubmissions = new Map();

  if (Array.isArray(input.submissions)) {
    input.submissions.forEach((entry) => {
      const name = sanitizeText(entry?.name, MAX_NAME);
      if (!name) return;

      const selections = {};
      DAYS.forEach((day) => {
        selections[day] = sanitizeText(entry?.selections?.[day], MAX_MEAL_NAME);
      });

      dedupedSubmissions.set(name.toLowerCase(), { name, selections });
    });
  }

  const submissions = Array.from(dedupedSubmissions.values());

  const weekLabel = sanitizeText(input.weekLabel || DEFAULT_WEEK_LABEL, MAX_WEEK_LABEL) || DEFAULT_WEEK_LABEL;
  const lookup = buildMealsLookup(mealsByDay);
  submissions.forEach((submission) => validateSelections(submission.name, submission.selections, lookup));

  return {
    weekLabel,
    mealsByDay,
    submissions
  };
}

async function getState() {
  const settingsRow = await get("SELECT value FROM settings WHERE key = 'week_label'");
  const mealRows = await all("SELECT day, name FROM meals ORDER BY day, name");

  const mealsByDay = DAYS.reduce((acc, day) => {
    acc[day] = [];
    return acc;
  }, {});

  mealRows.forEach((row) => {
    if (mealsByDay[row.day]) mealsByDay[row.day].push(row.name);
  });

  const submissionRows = await all("SELECT id, name FROM submissions ORDER BY created_at DESC, id DESC");
  const choiceRows = await all("SELECT submission_id, day, meal FROM submission_choices");

  const choicesBySubmission = {};
  choiceRows.forEach((row) => {
    if (!choicesBySubmission[row.submission_id]) {
      choicesBySubmission[row.submission_id] = {};
    }
    choicesBySubmission[row.submission_id][row.day] = row.meal;
  });

  const submissions = submissionRows.map((row) => {
    const selections = {};
    DAYS.forEach((day) => {
      selections[day] = choicesBySubmission[row.id]?.[day] || "";
    });
    return {
      name: row.name,
      selections
    };
  });

  return {
    weekLabel: settingsRow?.value || DEFAULT_WEEK_LABEL,
    mealsByDay,
    submissions
  };
}

async function replaceMeals(weekLabel, mealsByDay) {
  await run("BEGIN TRANSACTION");
  try {
    await run("INSERT OR REPLACE INTO settings (key, value) VALUES ('week_label', ?)", [weekLabel]);
    await run("DELETE FROM meals");

    for (const day of DAYS) {
      const meals = Array.isArray(mealsByDay[day]) ? mealsByDay[day] : [];
      for (const meal of meals) {
        await run("INSERT OR IGNORE INTO meals (day, name) VALUES (?, ?)", [day, meal]);
      }
    }

    await run("COMMIT");
  } catch (error) {
    await run("ROLLBACK");
    throw error;
  }
}

async function addSubmission(name, selections) {
  const cleanedName = sanitizeText(name, MAX_NAME);
  const normalizedSelections = {};
  DAYS.forEach((day) => {
    normalizedSelections[day] = sanitizeText(selections?.[day], MAX_MEAL_NAME);
  });

  const mealRows = await all("SELECT day, name FROM meals");
  const mealsByDay = DAYS.reduce((acc, day) => {
    acc[day] = [];
    return acc;
  }, {});
  mealRows.forEach((row) => {
    if (mealsByDay[row.day]) {
      mealsByDay[row.day].push(row.name);
    }
  });

  const lookup = buildMealsLookup(mealsByDay);
  validateSelections(cleanedName, normalizedSelections, lookup);

  await run("BEGIN TRANSACTION");
  try {
    const existing = await get("SELECT id FROM submissions WHERE name = ? COLLATE NOCASE", [cleanedName]);
    let submissionId;

    if (existing) {
      submissionId = existing.id;
      await run("UPDATE submissions SET name = ?, created_at = CURRENT_TIMESTAMP WHERE id = ?", [
        cleanedName,
        submissionId
      ]);
      await run("DELETE FROM submission_choices WHERE submission_id = ?", [submissionId]);
    } else {
      const inserted = await run("INSERT INTO submissions (name) VALUES (?)", [cleanedName]);
      submissionId = inserted.lastID;
    }

    for (const day of DAYS) {
      const meal = normalizedSelections[day];
      if (!meal) continue;
      await run(
        "INSERT INTO submission_choices (submission_id, day, meal) VALUES (?, ?, ?)",
        [submissionId, day, meal]
      );
    }

    await run("COMMIT");
  } catch (error) {
    await run("ROLLBACK");
    throw error;
  }
}

async function replaceAllData(inputState) {
  const next = normalizeIncomingState(inputState);

  await run("BEGIN TRANSACTION");
  try {
    await run("INSERT OR REPLACE INTO settings (key, value) VALUES ('week_label', ?)", [next.weekLabel]);
    await run("DELETE FROM submission_choices");
    await run("DELETE FROM submissions");
    await run("DELETE FROM meals");

    for (const day of DAYS) {
      for (const meal of next.mealsByDay[day]) {
        await run("INSERT OR IGNORE INTO meals (day, name) VALUES (?, ?)", [day, meal]);
      }
    }

    for (const submission of next.submissions) {
      const inserted = await run("INSERT INTO submissions (name) VALUES (?)", [submission.name]);
      for (const day of DAYS) {
        const meal = String(submission.selections[day] || "").trim();
        if (!meal) continue;
        await run(
          "INSERT INTO submission_choices (submission_id, day, meal) VALUES (?, ?, ?)",
          [inserted.lastID, day, meal]
        );
      }
    }

    await run("COMMIT");
  } catch (error) {
    await run("ROLLBACK");
    throw error;
  }
}

const app = express();
app.disable("x-powered-by");
app.set("trust proxy", 1);
app.use(helmet({ contentSecurityPolicy: false }));
app.use(compression());
app.use(express.json({ limit: "1mb" }));
app.use(express.static(__dirname));

app.get("/api/health", (req, res) => {
  res.json({ status: "ok" });
});

app.get("/api/worker-state", async (req, res) => {
  try {
    const state = await getState();
    res.json(pickWorkerState(state));
  } catch (error) {
    res.status(500).send(error.message || "Could not fetch worker state.");
  }
});

app.get("/api/state", requireAdmin, async (req, res) => {
  try {
    const state = await getState();
    res.json(state);
  } catch (error) {
    res.status(500).send(error.message || "Could not fetch state.");
  }
});

app.put("/api/admin/meals", requireAdmin, async (req, res) => {
  try {
    const payload = normalizeIncomingState({
      weekLabel: req.body?.weekLabel,
      mealsByDay: req.body?.mealsByDay,
      submissions: []
    });

    await replaceMeals(payload.weekLabel, payload.mealsByDay);
    res.json(await getState());
  } catch (error) {
    res.status(400).send(error.message || "Could not save meals.");
  }
});

app.post("/api/submissions", submissionRateLimit, async (req, res) => {
  try {
    const name = sanitizeText(req.body?.name, MAX_NAME);

    const selections = {};
    DAYS.forEach((day) => {
      selections[day] = sanitizeText(req.body?.selections?.[day], MAX_MEAL_NAME);
    });

    await addSubmission(name, selections);
    const state = await getState();
    res.json(pickWorkerState(state));
  } catch (error) {
    res.status(400).send(error.message || "Could not add submission.");
  }
});

app.delete("/api/submissions", requireAdmin, async (req, res) => {
  try {
    await run("DELETE FROM submission_choices");
    await run("DELETE FROM submissions");
    res.json(await getState());
  } catch (error) {
    res.status(500).send(error.message || "Could not clear submissions.");
  }
});

app.post("/api/import", requireAdmin, async (req, res) => {
  try {
    await replaceAllData(req.body || {});
    res.json(await getState());
  } catch (error) {
    res.status(400).send(error.message || "Could not import data.");
  }
});

app.get("*", (req, res) => {
  if (req.path.startsWith("/api/")) {
    return res.status(404).send("API route not found.");
  }
  res.sendFile(path.join(__dirname, "index.html"));
});

const PORT = Number(process.env.PORT) || 3000;
const server = app.listen(PORT, () => {
  console.log(`Meal selector running on port ${PORT}`);
});

function shutdown() {
  server.close(() => {
    db.close(() => process.exit(0));
  });
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
