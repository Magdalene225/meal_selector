const DAYS = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday"
];

const defaultData = {
  weekLabel: "Current Week",
  mealsByDay: DAYS.reduce((acc, day) => {
    acc[day] = [];
    return acc;
  }, {}),
  submissions: []
};

let state = structuredClone(defaultData);
const ADMIN_TOKEN_STORAGE_KEY = "mealSelectorAdminToken_v1";

const tabButtons = document.querySelectorAll(".tab-btn");
const tabPanels = document.querySelectorAll(".tab-panel");

const adminForm = document.getElementById("admin-form");
const workerForm = document.getElementById("worker-form");
const workerNameInput = document.getElementById("worker-name");
const adminDayInputs = document.getElementById("admin-day-inputs");
const workerDaySelectors = document.getElementById("worker-day-selectors");
const weekLabelInput = document.getElementById("week-label");
const workerMessage = document.getElementById("worker-message");
const adminMessage = document.getElementById("admin-message");
const clearSubmissionsBtn = document.getElementById("clear-submissions");
const dashboardWeek = document.getElementById("dashboard-week");
const totalsOutput = document.getElementById("totals-output");
const submissionsBody = document.getElementById("submissions-body");
const exportCsvBtn = document.getElementById("export-csv");
const exportJsonBtn = document.getElementById("export-json");
const importJsonInput = document.getElementById("import-json");
const adminTokenInput = document.getElementById("admin-token");
const saveAdminTokenBtn = document.getElementById("save-admin-token");
const clearAdminTokenBtn = document.getElementById("clear-admin-token");
const adminAuthMessage = document.getElementById("admin-auth-message");
const adminContent = document.getElementById("admin-content");

const isAdminPage = Boolean(adminForm);

function getAdminToken() {
  return sessionStorage.getItem(ADMIN_TOKEN_STORAGE_KEY) || "";
}

function setAdminToken(token) {
  if (!token) {
    sessionStorage.removeItem(ADMIN_TOKEN_STORAGE_KEY);
    return;
  }
  sessionStorage.setItem(ADMIN_TOKEN_STORAGE_KEY, token);
}

function setAdminPortalLocked(locked, message = "") {
  if (!adminContent) return;
  adminContent.hidden = locked;
  if (adminAuthMessage) {
    adminAuthMessage.textContent = message;
  }
}

function normalizeStateShape(raw) {
  return {
    weekLabel: raw?.weekLabel || defaultData.weekLabel,
    mealsByDay: { ...defaultData.mealsByDay, ...(raw?.mealsByDay || {}) },
    submissions: Array.isArray(raw?.submissions) ? raw.submissions : []
  };
}

async function apiFetch(path, options = {}) {
  const { requiresAdmin, ...fetchOptions } = options;

  const headers = {
    ...(fetchOptions.headers || {})
  };

  if (fetchOptions.body && !headers["Content-Type"]) {
    headers["Content-Type"] = "application/json";
  }

  if (requiresAdmin) {
    const token = getAdminToken();
    if (!token) {
      throw new Error("Admin token is required.");
    }
    headers["x-admin-token"] = token;
  }

  const response = await fetch(path, {
    headers,
    ...fetchOptions
  });

  if (!response.ok) {
    const message = await response.text();
    throw new Error(message || `Request failed with status ${response.status}`);
  }

  if (response.status === 204) return null;
  return response.json();
}

async function loadStateFromServer() {
  const endpoint = isAdminPage ? "/api/state" : "/api/worker-state";
  const data = await apiFetch(endpoint, {
    requiresAdmin: isAdminPage
  });
  state = normalizeStateShape(data);
}

async function unlockAdminPortal() {
  if (!isAdminPage) return;

  try {
    const data = await apiFetch("/api/state", { requiresAdmin: true });
    state = normalizeStateShape(data);
    refreshAllViews();
    setAdminPortalLocked(false, "Admin access granted.");
  } catch (error) {
    setAdminPortalLocked(true, error.message || "Admin access denied.");
    throw error;
  }
}

function setupTabs() {
  if (tabButtons.length === 0 || tabPanels.length === 0) return;

  tabButtons.forEach((btn) => {
    btn.addEventListener("click", () => {
      const target = btn.dataset.tab;
      const panel = document.getElementById(target);
      if (!panel) return;
      tabButtons.forEach((b) => b.classList.remove("active"));
      tabPanels.forEach((p) => p.classList.remove("active"));
      btn.classList.add("active");
      panel.classList.add("active");
    });
  });
}

function renderAdminInputs() {
  if (!adminDayInputs || !weekLabelInput) return;

  adminDayInputs.innerHTML = "";
  DAYS.forEach((day) => {
    const box = document.createElement("div");
    box.className = "day-box";

    const title = document.createElement("h4");
    title.textContent = day;

    const hint = document.createElement("p");
    hint.textContent = "Enter one meal per line (commas also supported).";
    hint.style.margin = "0 0 0.4rem";
    hint.style.fontSize = "0.88rem";

    const input = document.createElement("textarea");
    input.rows = 3;
    input.name = `admin-${day}`;
    input.placeholder = "fried rice\nred red\nnight meal";
    input.value = (state.mealsByDay[day] || []).join("\n");

    box.append(title, hint, input);
    adminDayInputs.appendChild(box);
  });

  weekLabelInput.value = state.weekLabel;
}

function renderWorkerSelectors() {
  if (!workerDaySelectors) return;

  workerDaySelectors.innerHTML = "";
  DAYS.forEach((day) => {
    const box = document.createElement("div");
    box.className = "day-box";

    const title = document.createElement("h4");
    title.textContent = day;

    const select = document.createElement("select");
    select.name = `worker-${day}`;
    select.required = true;

    const placeholder = document.createElement("option");
    placeholder.value = "";
    placeholder.textContent = "Choose a meal";
    placeholder.disabled = true;
    placeholder.selected = true;

    select.appendChild(placeholder);

    const meals = state.mealsByDay[day] || [];
    if (meals.length === 0) {
      const noMeals = document.createElement("option");
      noMeals.value = "";
      noMeals.textContent = "No meals set by admin";
      select.appendChild(noMeals);
      select.required = false;
    } else {
      meals.forEach((meal) => {
        const option = document.createElement("option");
        option.value = meal;
        option.textContent = meal;
        select.appendChild(option);
      });
    }

    box.append(title, select);
    workerDaySelectors.appendChild(box);
  });
}

function countTotals() {
  const totals = DAYS.reduce((acc, day) => {
    acc[day] = {};
    return acc;
  }, {});

  state.submissions.forEach((submission) => {
    DAYS.forEach((day) => {
      const meal = submission.selections[day];
      if (!meal) return;
      totals[day][meal] = (totals[day][meal] || 0) + 1;
    });
  });

  return totals;
}

function renderDashboard() {
  if (!dashboardWeek || !totalsOutput || !submissionsBody) return;

  dashboardWeek.textContent = `Week: ${state.weekLabel}`;

  const totals = countTotals();
  totalsOutput.innerHTML = "";

  DAYS.forEach((day) => {
    const card = document.createElement("div");
    card.className = "total-card";
    const title = document.createElement("h4");
    title.textContent = day;

    const list = document.createElement("ul");
    const entries = Object.entries(totals[day]);

    if (entries.length === 0) {
      const item = document.createElement("li");
      item.textContent = "No selections yet";
      list.appendChild(item);
    } else {
      entries.sort((a, b) => b[1] - a[1]).forEach(([meal, count]) => {
        const item = document.createElement("li");
        item.textContent = `${meal}: ${count}`;
        list.appendChild(item);
      });
    }

    card.append(title, list);
    totalsOutput.appendChild(card);
  });

  submissionsBody.innerHTML = "";

  if (state.submissions.length === 0) {
    const row = document.createElement("tr");
    row.innerHTML = "<td colspan='2'>No submissions yet.</td>";
    submissionsBody.appendChild(row);
    return;
  }

  state.submissions.forEach((submission) => {
    const row = document.createElement("tr");
    const nameTd = document.createElement("td");
    const picksTd = document.createElement("td");

    nameTd.textContent = submission.name;
    picksTd.textContent = DAYS.map((day) => `${day}: ${submission.selections[day] || "-"}`).join(" | ");

    row.append(nameTd, picksTd);
    submissionsBody.appendChild(row);
  });
}

function refreshAllViews() {
  renderAdminInputs();
  renderWorkerSelectors();
  renderDashboard();
}

if (adminForm) {
  adminForm.addEventListener("submit", async (event) => {
    event.preventDefault();

    const nextWeekLabel = weekLabelInput.value.trim() || "Current Week";
    const mealsByDay = {};

    DAYS.forEach((day) => {
      const textarea = adminForm.querySelector(`[name='admin-${day}']`);
      const meals = textarea.value
        .split(/\n|,/)
        .map((m) => m.trim())
        .filter(Boolean);

      mealsByDay[day] = Array.from(new Set(meals));
    });

    try {
      const updated = await apiFetch("/api/admin/meals", {
        method: "PUT",
        requiresAdmin: true,
        body: JSON.stringify({
          weekLabel: nextWeekLabel,
          mealsByDay
        })
      });
      state = normalizeStateShape(updated);
      refreshAllViews();
      if (adminMessage) {
        adminMessage.textContent = "Weekly meals saved successfully.";
      }
    } catch (error) {
      if (adminMessage) {
        adminMessage.textContent = error.message || "Failed to save weekly meals.";
      }
    }
  });
}

if (workerForm) {
  workerForm.addEventListener("submit", async (event) => {
    event.preventDefault();

    const name = workerNameInput?.value.trim() || "";
    if (!name) {
      if (workerMessage) {
        workerMessage.textContent = "Please enter your name.";
      }
      return;
    }

    const selections = {};
    DAYS.forEach((day) => {
      const select = workerForm.querySelector(`[name='worker-${day}']`);
      selections[day] = select?.value || "";
    });

    try {
      const updated = await apiFetch("/api/submissions", {
        method: "POST",
        body: JSON.stringify({ name, selections })
      });

      state = normalizeStateShape(updated);
      workerForm.reset();
      refreshAllViews();
      if (workerMessage) {
        workerMessage.textContent = "Your meal choices were submitted.";
      }
    } catch (error) {
      if (workerMessage) {
        workerMessage.textContent = error.message || "Failed to submit your choices.";
      }
    }
  });
}

if (clearSubmissionsBtn) {
  clearSubmissionsBtn.addEventListener("click", async () => {
    const ok = confirm("Clear all worker submissions? This cannot be undone.");
    if (!ok) return;
    try {
      const updatedState = await apiFetch("/api/submissions", { method: "DELETE", requiresAdmin: true });
      state = normalizeStateShape(updatedState);
      refreshAllViews();
      if (adminMessage) {
        adminMessage.textContent = "All worker submissions were cleared.";
      }
    } catch (error) {
      if (adminMessage) {
        adminMessage.textContent = error.message || "Failed to clear submissions.";
      }
    }
  });
}

function downloadTextFile(filename, content, type) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

if (exportCsvBtn) {
  exportCsvBtn.addEventListener("click", () => {
    const totals = countTotals();
    const rows = [["Day", "Meal", "Count"]];

    DAYS.forEach((day) => {
      const dayEntries = Object.entries(totals[day]);
      if (dayEntries.length === 0) rows.push([day, "No selections", "0"]);
      dayEntries.forEach(([meal, count]) => rows.push([day, meal, String(count)]));
    });

    const csv = rows
      .map((row) => row.map((cell) => `"${cell.replaceAll('"', '""')}"`).join(","))
      .join("\n");

    downloadTextFile("meal-totals.csv", csv, "text/csv;charset=utf-8");
  });
}

if (exportJsonBtn) {
  exportJsonBtn.addEventListener("click", () => {
    downloadTextFile("meal-selector-data.json", JSON.stringify(state, null, 2), "application/json");
  });
}

if (importJsonInput) {
  importJsonInput.addEventListener("change", async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;

    try {
      const text = await file.text();
      const parsed = JSON.parse(text);

      const updated = await apiFetch("/api/import", {
        method: "POST",
        requiresAdmin: true,
        body: JSON.stringify(parsed)
      });

      state = normalizeStateShape(updated);
      refreshAllViews();
      if (adminMessage) {
        adminMessage.textContent = "Data imported successfully.";
      }
    } catch (error) {
      if (adminMessage) {
        adminMessage.textContent = error.message || "Failed to import JSON file.";
      }
    } finally {
      importJsonInput.value = "";
    }
  });
}

async function initialize() {
  setupTabs();

  if (saveAdminTokenBtn) {
    saveAdminTokenBtn.addEventListener("click", async () => {
      const token = adminTokenInput?.value.trim() || "";
      if (!token) {
        setAdminPortalLocked(true, "Enter an admin token.");
        return;
      }
      setAdminToken(token);
      try {
        await unlockAdminPortal();
      } catch {
      }
    });
  }

  if (clearAdminTokenBtn) {
    clearAdminTokenBtn.addEventListener("click", () => {
      setAdminToken("");
      if (adminTokenInput) adminTokenInput.value = "";
      setAdminPortalLocked(true, "Admin token cleared.");
    });
  }

  try {
    if (isAdminPage) {
      const existingToken = getAdminToken();
      if (!existingToken) {
        setAdminPortalLocked(true, "Enter admin token to continue.");
        return;
      }

      if (adminTokenInput) {
        adminTokenInput.value = existingToken;
      }
      await unlockAdminPortal();
      return;
    }

    await loadStateFromServer();
    refreshAllViews();
  } catch (error) {
    if (workerMessage) {
      workerMessage.textContent = "Could not load app data from server.";
    }
    if (adminMessage) {
      adminMessage.textContent = error.message || "Could not connect to server.";
    }
    if (isAdminPage) {
      setAdminPortalLocked(true, error.message || "Could not connect to server.");
    }
    refreshAllViews();
  }
}

initialize();
