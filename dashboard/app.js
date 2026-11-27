/*
 * BackupVault dashboard
 * Plain JavaScript; no frontend framework or added runtime dependencies.
 * All data is loaded from the FastAPI application running on the same host.
 */

const API_BASE = "";
const state = {
  page: "overview",
  backups: [],
  filteredBackups: [],
  status: null,
  alerts: [],
  restoreTests: [],
  restores: [],
  schedule: null,
  backupLimit: 100,
  totalBackups: 0,
  loading: false
};

const PAGE_META = {
  overview: ["Overview", "A clear view of recent backups, checks and recovery activity."],
  backups: ["Backups", "Find a backup, review its details or run an integrity check."],
  recovery: ["Recovery", "Restore a selected backup and review automated recovery checks."],
  alerts: ["Alerts", "Review backup and recovery warnings and recorded email delivery."],
  schedule: ["Schedule", "See when backups are planned and how often alert checks run."],
  cli: ["CLI guide", "Useful commands for working with BackupVault from PowerShell."]
};

const CLI_COMMANDS = [
  {
    title: "Create a backup",
    description: "Create a manual backup of the configured customer database. Backup creation also runs verification and an automated restore test.",
    command: "python cli\\backup_vault_cli.py backup --database customer_db"
  },
  {
    title: "List backups",
    description: "Show recent backup files with their dates, sizes and current status.",
    command: "python cli\\backup_vault_cli.py list --limit 20"
  },
  {
    title: "View backup history",
    description: "Review backup records and total stored backup size.",
    command: "python cli\\backup_vault_cli.py history --limit 20"
  },
  {
    title: "Verify a backup",
    description: "Check that a saved backup exists, is readable and matches its recorded checksum.",
    command: "python cli\\backup_vault_cli.py verify 38"
  },
  {
    title: "Restore by date",
    description: "Restore the latest successful backup from the selected date into an existing empty database.",
    command: "python cli\\backup_vault_cli.py restore --date 2026_11_27 --target customer_db_restore_test"
  },
  {
    title: "Test a backup",
    description: "Restore a backup into a temporary database, compare its saved table details and remove the temporary database.",
    command: "python cli\\backup_vault_cli.py test --backup backup_file.sql.gz"
  },
  {
    title: "Show current status",
    description: "Display the latest backup, recent success rate and saved schedule information.",
    command: "python cli\\backup_vault_cli.py status"
  },
  {
    title: "Run the scheduler",
    description: "Start the scheduler in the terminal. Stop it with Ctrl+C when finished.",
    command: "python cli\\backup_vault_cli.py schedule"
  }
];

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, character => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[character]);
}

function formatBytes(value) {
  const bytes = Number(value);
  if (!Number.isFinite(bytes) || bytes < 0) return "—";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / (1024 ** 2)).toFixed(2)} MB`;
  return `${(bytes / (1024 ** 3)).toFixed(2)} GB`;
}

function asLocalDate(value) {
  if (!value) return null;
  const normalised = typeof value === "string" && value.includes(" ") && !value.includes("T")
    ? value.replace(" ", "T")
    : value;
  const date = new Date(normalised);
  return Number.isNaN(date.getTime()) ? null : date;
}

function formatDateTime(value) {
  if (!value) return "—";
  const date = asLocalDate(value);
  if (!date) return String(value);
  return date.toLocaleString(undefined, {
    year: "numeric", month: "short", day: "2-digit",
    hour: "2-digit", minute: "2-digit"
  });
}

function formatDate(value) {
  if (!value) return "—";
  const date = asLocalDate(value);
  return date ? date.toLocaleDateString() : String(value);
}

function formatDuration(seconds) {
  if (seconds === null || seconds === undefined || seconds === "") return "—";
  const value = Number(seconds);
  if (!Number.isFinite(value)) return "—";
  if (value < 60) return `${value} sec`;
  return `${Math.floor(value / 60)} min ${value % 60} sec`;
}

function statusClass(value) {
  const status = String(value || "").toUpperCase().replace(/_/g, "-");
  if (["PASS", "SUCCESS", "SENT", "HEALTHY"].includes(status)) return "status-pass";
  if (["FAIL", "FAILED", "NOT-RUNNING"].includes(status)) return "status-fail";
  if (["PENDING", "RUNNING", "IN-PROGRESS"].includes(status)) return "status-pending";
  return "status-neutral";
}

function statusBadge(value, fallback = "NOT RUN") {
  const label = String(value || fallback).replace(/_/g, " ");
  return `<span class="status-badge ${statusClass(value)}">${escapeHtml(label)}</span>`;
}

function sourceLabel(createdBy) {
  const value = String(createdBy || "").toLowerCase();
  if (value.includes("sched") || value === "system") return "Scheduled";
  if (value.includes("manual") || value.includes("cli")) return "Manual / CLI";
  return createdBy || "Not recorded";
}

async function apiRequest(path, options = {}) {
  const response = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers: {
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...(options.headers || {})
    }
  });

  const contentType = response.headers.get("content-type") || "";
  const payload = contentType.includes("application/json")
    ? await response.json()
    : await response.text();

  if (!response.ok) {
    const message = payload && typeof payload === "object"
      ? (payload.detail || payload.error || payload.message || `Request failed (${response.status})`)
      : (payload || `Request failed (${response.status})`);
    throw new Error(String(message));
  }
  return payload;
}

function showToast(message, type = "info") {
  const region = $("#toastRegion");
  if (!region) return;
  const toast = document.createElement("div");
  toast.className = `toast ${type === "error" ? "is-error" : type === "success" ? "is-success" : ""}`;
  toast.textContent = message;
  region.appendChild(toast);
  window.setTimeout(() => toast.remove(), 4200);
}

function setConnection(isConnected) {
  const badge = $("#connectionStatus");
  if (!badge) return;
  badge.classList.remove("is-checking", "is-connected", "is-offline");
  badge.classList.add(isConnected ? "is-connected" : "is-offline");
  $("#connectionText").textContent = isConnected ? "Connected" : "Not connected";
}

function setPage(page, updateHash = true) {
  if (!PAGE_META[page]) return;
  state.page = page;
  $$(".page-view").forEach(section => section.classList.toggle("active", section.id === `page-${page}`));
  $$(".nav-link").forEach(button => {
    const active = button.dataset.page === page;
    button.classList.toggle("active", active);
    if (active) button.setAttribute("aria-current", "page");
    else button.removeAttribute("aria-current");
  });
  $("#pageTitle").textContent = PAGE_META[page][0];
  $("#pageSubtitle").textContent = PAGE_META[page][1];
  if (updateHash && window.location.hash !== `#${page}`) history.replaceState(null, "", `#${page}`);

  if (page === "overview") loadOverview();
  if (page === "backups") loadBackups();
  if (page === "recovery") loadRecovery();
  if (page === "alerts") loadAlerts();
  if (page === "schedule") loadSchedule();
  if (page === "cli") renderCliGuide();
}

function renderOverviewBackups(items) {
  const body = $("#overviewBackupRows");
  if (!items.length) {
    body.innerHTML = `<tr><td colspan="6" class="table-message">No backup records have been created yet.</td></tr>`;
    return;
  }
  body.innerHTML = items.slice(0, 6).map(row => `
    <tr>
      <td><span class="table-primary">Backup #${escapeHtml(row.backup_id)}</span><span class="table-secondary">${escapeHtml(row.file_name)}</span></td>
      <td>${escapeHtml(formatDateTime(row.created_at))}</td>
      <td><span class="database-label">${escapeHtml(row.database_name)}</span></td>
      <td>${statusBadge(row.status)}</td>
      <td>${statusBadge(row.verification_status, "PENDING")}</td>
      <td>${statusBadge(row.restore_test_status, "NOT RUN")}</td>
    </tr>`).join("");
}

function renderActivity(items) {
  const box = $("#overviewActivity");
  if (!items.length) {
    box.innerHTML = `<div class="table-message">No recent backup activity.</div>`;
    return;
  }
  box.innerHTML = items.slice(0, 6).map(row => {
    const status = String(row.status || "").toUpperCase();
    const marker = status === "SUCCESS" ? "is-success" : status === "FAILED" ? "is-failed" : "";
    return `<div class="activity-item">
      <span class="activity-marker ${marker}" aria-hidden="true"></span>
      <div class="activity-copy"><strong>${escapeHtml(row.file_name || `Backup #${row.backup_id}`)}</strong>
      <small>${escapeHtml(row.database_name || "Database not recorded")} · ${escapeHtml(formatDateTime(row.created_at))} · ${escapeHtml(row.status || "Unknown")}</small></div>
    </div>`;
  }).join("");
}

function renderOverviewAlerts(items) {
  const box = $("#overviewAlerts");
  if (!items.length) {
    box.innerHTML = `<div class="table-message">No alert messages have been recorded.</div>`;
    return;
  }
  box.innerHTML = items.slice(0, 4).map(alert => `
    <div class="alert-summary-item">
      <div><strong>${escapeHtml(String(alert.alert_type || "Alert").replace(/_/g, " "))}</strong><small>${escapeHtml(formatDateTime(alert.created_at))} · ${escapeHtml(alert.message || "No message")}</small></div>
      ${statusBadge(Number(alert.is_sent) === 1 || alert.is_sent === true ? "SENT" : "PENDING")}
    </div>`).join("");
}

async function loadOverview() {
  const [statusResult, historyResult, alertResult] = await Promise.allSettled([
    apiRequest("/api/status"),
    apiRequest("/api/backups/history?limit=20&offset=0"),
    apiRequest("/api/alerts?limit=8")
  ]);

  const connected = statusResult.status === "fulfilled" || historyResult.status === "fulfilled";
  setConnection(connected);

  if (statusResult.status === "fulfilled") {
    const status = statusResult.value || {};
    state.status = status;
    $("#overviewLastFile").textContent = status.last_file || "No backups yet";
    $("#overviewLastMeta").textContent = status.last_status
      ? `${status.last_status} · ${formatDateTime(status.last_time)}`
      : "No backup information is available yet.";
    $("#overviewNextRun").textContent = status.next_run_at ? formatDateTime(status.next_run_at) : "Not scheduled";
    $("#overviewScheduleMeta").textContent = status.cron_expression ? `Schedule: ${humaniseCron(status.cron_expression)}` : "No saved schedule found.";
    $("#overviewStorage").textContent = formatBytes(status.total_storage);
    $("#overviewStorageMeta").textContent = `${Number(status.total || 0).toLocaleString()} successful backup(s)`;
    $("#overviewSuccessRate").textContent = status.success_rate === null || status.success_rate === undefined
      ? "—" : `${Number(status.success_rate).toFixed(1)}%`;
    $("#overviewSuccessMeta").textContent = `From ${Number(status.recent_count || 0)} recent backup attempt(s)`;
  } else {
    $("#overviewLastFile").textContent = "Unavailable";
    $("#overviewLastMeta").textContent = "The status service could not be reached.";
    $("#overviewNextRun").textContent = "Unavailable";
    $("#overviewScheduleMeta").textContent = "Schedule information could not be loaded.";
    $("#overviewStorage").textContent = "Unavailable";
    $("#overviewSuccessRate").textContent = "Unavailable";
  }

  if (historyResult.status === "fulfilled") {
    const history = historyResult.value || {};
    state.backups = history.items || [];
    renderOverviewBackups(state.backups);
    renderActivity(state.backups);
  } else {
    $("#overviewBackupRows").innerHTML = `<tr><td colspan="6" class="table-message">Backup history could not be loaded: ${escapeHtml(historyResult.reason?.message || "Unknown error")}</td></tr>`;
    $("#overviewActivity").innerHTML = `<div class="table-message">Recent activity is unavailable.</div>`;
  }

  if (alertResult.status === "fulfilled") {
    const result = alertResult.value || {};
    state.alerts = result.items || [];
    renderOverviewAlerts(state.alerts);
  } else {
    $("#overviewAlerts").innerHTML = `<div class="table-message">Alert history is unavailable.</div>`;
  }

  $("#lastUpdated").textContent = `Updated ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
}

function buildHistoryUrl() {
  const params = new URLSearchParams({ limit: String(state.backupLimit), offset: "0" });
  const from = $("#backupFromDate").value;
  const to = $("#backupToDate").value;
  if (from) params.set("date_from", `${from} 00:00:00`);
  if (to) params.set("date_to", `${to} 23:59:59`);
  return `/api/backups/history?${params.toString()}`;
}

function applyClientBackupFilters(items) {
  const database = $("#backupDatabaseFilter").value;
  const status = $("#backupStatusFilter").value;
  const source = $("#backupCreatedByFilter").value;
  const search = $("#backupSearch").value.trim().toLowerCase();
  return items.filter(row => {
    if (database && row.database_name !== database) return false;
    if (status && String(row.status).toUpperCase() !== status) return false;
    if (source === "manual" && !/(manual|cli)/i.test(row.created_by || "")) return false;
    if (source === "scheduler" && !/(sched|system)/i.test(row.created_by || "")) return false;
    if (search && !String(row.file_name || "").toLowerCase().includes(search)) return false;
    return true;
  });
}

function renderBackupRows(items) {
  const body = $("#backupRows");
  if (!items.length) {
    body.innerHTML = `<tr><td colspan="10" class="table-message">No backups match these filters.</td></tr>`;
    return;
  }
  body.innerHTML = items.map(row => `
    <tr>
      <td class="table-id">#${escapeHtml(row.backup_id)}</td>
      <td>${escapeHtml(formatDateTime(row.created_at))}</td>
      <td><span class="database-label">${escapeHtml(row.database_name)}</span></td>
      <td><span class="table-primary mono" title="${escapeHtml(row.file_name)}">${escapeHtml(row.file_name)}</span><span class="table-secondary" title="${escapeHtml(row.file_path || "")}">${escapeHtml(row.file_path || "")}</span></td>
      <td>${escapeHtml(formatBytes(row.compressed_size_bytes ?? row.file_size_bytes))}</td>
      <td>${escapeHtml(sourceLabel(row.created_by))}</td>
      <td>${statusBadge(row.status)}</td>
      <td>${statusBadge(row.verification_status, "PENDING")}</td>
      <td>${statusBadge(row.restore_test_status, "NOT RUN")}</td>
      <td><div class="row-actions"><button class="small-button" type="button" data-action="details" data-id="${Number(row.backup_id)}">Details</button><button class="small-button" type="button" data-action="verify" data-id="${Number(row.backup_id)}">Verify</button><button class="small-button primary-small" type="button" data-action="test" data-id="${Number(row.backup_id)}">Test</button></div></td>
    </tr>`).join("");
}

async function loadBackups() {
  const body = $("#backupRows");
  body.innerHTML = `<tr><td colspan="10" class="table-message">Loading backup records…</td></tr>`;
  try {
    const result = await apiRequest(buildHistoryUrl());
    state.backups = result.items || [];
    state.totalBackups = Number(result.total || state.backups.length);
    populateDatabaseFilter(state.backups);
    state.filteredBackups = applyClientBackupFilters(state.backups);
    renderBackupRows(state.filteredBackups);
    $("#backupRecordCount").textContent = `${state.filteredBackups.length} shown`;
    $("#backupFooterText").textContent = `${state.totalBackups.toLocaleString()} total record(s) · ${formatBytes(result.total_storage)} successful backup storage in this date range`;
    $("#loadMoreBackups").hidden = state.backups.length < state.backupLimit || state.backupLimit >= 500;
    populateRestoreBackupSelect();
    setConnection(true);
  } catch (error) {
    setConnection(false);
    body.innerHTML = `<tr><td colspan="10" class="table-message">Backup history could not be loaded: ${escapeHtml(error.message)}</td></tr>`;
    $("#backupRecordCount").textContent = "Unavailable";
  }
}

function populateDatabaseFilter(items) {
  const select = $("#backupDatabaseFilter");
  const selected = select.value;
  const databases = [...new Set(items.map(item => item.database_name).filter(Boolean))].sort();
  select.innerHTML = `<option value="">All databases</option>${databases.map(db => `<option value="${escapeHtml(db)}">${escapeHtml(db)}</option>`).join("")}`;
  if (databases.includes(selected)) select.value = selected;
}

function populateRestoreBackupSelect() {
  const select = $("#restoreBackupSelect");
  if (!select) return;
  const current = select.value;
  const rows = (state.backups || []).filter(row => String(row.status).toUpperCase() === "SUCCESS");
  select.innerHTML = `<option value="">Select a successful backup</option>${rows.map(row => `<option value="${Number(row.backup_id)}" data-file="${escapeHtml(row.file_name)}">#${Number(row.backup_id)} · ${escapeHtml(row.file_name)} · ${escapeHtml(formatDateTime(row.created_at))}</option>`).join("")}`;
  if (rows.some(row => String(row.backup_id) === current)) select.value = current;
}

async function refreshBackupFilters() {
  await loadBackups();
  state.filteredBackups = applyClientBackupFilters(state.backups);
  renderBackupRows(state.filteredBackups);
  $("#backupRecordCount").textContent = `${state.filteredBackups.length} shown`;
}

async function openBackupDetails(backupId) {
  const dialog = $("#backupDetailsDialog");
  $("#detailsTitle").textContent = `Backup #${backupId}`;
  $("#backupDetailsContent").innerHTML = `<p class="table-message">Loading backup details…</p>`;
  $("#backupDetailsActions").innerHTML = "";
  if (typeof dialog.showModal === "function") dialog.showModal();
  try {
    const [backup, verifications] = await Promise.all([
      apiRequest(`/api/backups/${backupId}`),
      apiRequest(`/api/backups/${backupId}/verifications?limit=10`)
    ]);
    const detailPairs = [
      ["Backup ID", backup.backup_id], ["Database", backup.database_name],
      ["File name", backup.file_name], ["Created", formatDateTime(backup.created_at)],
      ["Created by", sourceLabel(backup.created_by)], ["Backup status", backup.status],
      ["Integrity check", backup.verification_status], ["Restore test", backup.restore_test_status],
      ["Original size", formatBytes(backup.file_size_bytes)],
      ["Stored size", formatBytes(backup.compressed_size_bytes ?? backup.file_size_bytes)],
      ["Duration", formatDuration(backup.duration_seconds)], ["Storage location", backup.file_path],
      ["SHA-256 checksum", backup.checksum_sha256]
    ];
    const details = detailPairs.map(([label, value]) => `<div class="detail-item"><span>${escapeHtml(label)}</span><strong>${escapeHtml(value ?? "—")}</strong></div>`).join("");
    const checks = (verifications || []).length
      ? verifications.map(item => `<span class="status-badge ${statusClass(item.result)}">${escapeHtml(item.result)} · ${escapeHtml(formatDateTime(item.checked_at))}</span>`).join("")
      : `<span class="table-secondary">No integrity checks have been recorded.</span>`;
    $("#backupDetailsContent").innerHTML = `<div class="detail-grid">${details}</div><h3 class="detail-subheading">Integrity check history</h3><div class="detail-verification">${checks}</div>`;
    $("#backupDetailsActions").innerHTML = `
      <button class="button button-secondary" type="button" data-action="verify" data-id="${Number(backupId)}">Run integrity check</button>
      <button class="button button-secondary" type="button" data-action="test" data-id="${Number(backupId)}">Test recovery</button>
      <button class="button button-primary" type="button" data-action="use-for-restore" data-id="${Number(backupId)}">Use this backup</button>`;
  } catch (error) {
    $("#backupDetailsContent").innerHTML = `<p class="table-message">Backup details could not be loaded: ${escapeHtml(error.message)}</p>`;
  }
}

async function verifyBackup(backupId) {
  showToast(`Checking backup #${backupId}…`);
  try {
    const result = await apiRequest(`/api/backups/${backupId}/verify`, { method: "POST" });
    const passed = String(result.result).toUpperCase() === "PASS";
    showToast(`Backup #${backupId}: ${passed ? "integrity check passed" : "integrity check failed"}.`, passed ? "success" : "error");
    await refreshCurrentData();
    if ($("#backupDetailsDialog").open) await openBackupDetails(backupId);
  } catch (error) {
    showToast(`Integrity check could not be completed: ${error.message}`, "error");
  }
}

async function runRestoreTest(backupId) {
  const confirmed = window.confirm(
    `Run a recovery test for backup #${backupId}? A temporary database will be created and removed.`
  );

  if (!confirmed) return;

  showToast(`Recovery test started for backup #${backupId}.`);

  try {
    const result = await apiRequest(
      `/api/backups/${backupId}/test`,
      { method: "POST" }
    );

    const status = String(result.status || "").toUpperCase();

    if (status === "PASS") {
      showToast(`Backup #${backupId}: recovery test passed.`, "success");
    } else if (status === "UNVERIFIED") {
      showToast(
        `Backup #${backupId} was restored, but its original integrity cannot be verified because no manifest exists.`
      );
    } else {
      showToast(
        `Backup #${backupId}: recovery test failed. Check the test details.`,
        "error"
      );
    }

    await refreshCurrentData();

    if ($("#backupDetailsDialog").open) {
      await openBackupDetails(backupId);
    }
  } catch (error) {
    showToast(
      `Recovery test could not run: ${error.message}`,
      "error"
    );
  }
}


async function createBackup() {
  const confirmed = window.confirm("Create a manual backup of customer_db now? BackupVault will also run its configured verification and automated recovery test.");
  if (!confirmed) return;
  const button = $("#createBackupButton");
  button.disabled = true;
  button.innerHTML = `<span class="button-spinner" aria-hidden="true"></span>Creating backup…`;
  showToast("Backup creation has started. Keep this page open until it finishes.");
  try {
    const result = await apiRequest("/api/backups", {
      method: "POST",
      body: JSON.stringify({ database_name: "customer_db", created_by: "manual" })
    });
    if (String(result.status).toUpperCase() === "FAILED") throw new Error(result.error || "Backup creation failed.");
    const recoveryStatus = String(result.restore_test?.status || "").toUpperCase();
    if (recoveryStatus === "FAIL") {
      showToast(`Backup created, but its automated recovery test failed. Check the Recovery and Alerts sections.`, "error");
    } else {
      showToast(`Backup created: ${result.file_name || `#${result.backup_id}`}.`, "success");
    }
    await loadOverview();
    if (state.page !== "overview") await refreshCurrentData();
  } catch (error) {
    showToast(`Backup could not be completed: ${error.message}`, "error");
  } finally {
    button.disabled = false;
    button.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>Create backup`;
  }
}

async function loadRecovery() {
  const results = await Promise.allSettled([
    apiRequest("/api/restore-tests?limit=100"),
    apiRequest("/api/restores?limit=100"),
    apiRequest("/api/backups/history?limit=500&offset=0")
  ]);

  const tests = results[0];
  const restores = results[1];
  const history = results[2];
  let anySuccess = false;

  if (tests.status === "fulfilled") {
    state.restoreTests = tests.value.items || [];
    renderRestoreTests(state.restoreTests);
    anySuccess = true;
  } else {
    $("#restoreTestRows").innerHTML = `<tr><td colspan="8" class="table-message">Restore-test history could not be loaded: ${escapeHtml(tests.reason?.message || "Unknown error")}</td></tr>`;
  }

  if (restores.status === "fulfilled") {
    state.restores = restores.value.items || [];
    renderRestoreHistory(state.restores);
    anySuccess = true;
  } else {
    $("#restoreHistoryRows").innerHTML = `<tr><td colspan="7" class="table-message">Restore history could not be loaded: ${escapeHtml(restores.reason?.message || "Unknown error")}</td></tr>`;
  }

  if (history.status === "fulfilled") {
    state.backups = history.value.items || [];
    populateRestoreBackupSelect();
    anySuccess = true;
  } else {
    $("#restoreBackupSelect").innerHTML = `<option value="">Backup list unavailable</option>`;
  }

  setConnection(anySuccess);
}

function renderRestoreTests(items) {
  const body = $("#restoreTestRows");
  if (!items.length) {
    body.innerHTML = `<tr><td colspan="8" class="table-message">No automated recovery tests have been recorded.</td></tr>`;
    return;
  }
  body.innerHTML = items.map(item => `
    <tr>
      <td class="table-id">#${escapeHtml(item.test_id)}</td>
      <td>#${escapeHtml(item.backup_id)}<span class="table-secondary">${escapeHtml(item.file_name || "")}</span></td>
      <td>${escapeHtml(formatDateTime(item.started_at))}</td>
      <td>${item.row_count_original == null ? "—" : Number(item.row_count_original).toLocaleString()}</td>
      <td>${item.row_count_restored == null ? "—" : Number(item.row_count_restored).toLocaleString()}</td>
      <td>${item.checksum_match === null || item.checksum_match === undefined ? "—" : statusBadge(Number(item.checksum_match) === 1 || item.checksum_match === true ? "PASS" : "FAIL")}</td>
      <td>${statusBadge(item.status)}</td>
      <td><span class="error-details" title="${escapeHtml(item.error_message || item.test_db_name || "No error details")}">${escapeHtml(item.error_message || item.test_db_name || "—")}</span></td>
    </tr>`).join("");
}

function renderRestoreHistory(items) {
  const body = $("#restoreHistoryRows");
  if (!items.length) {
    body.innerHTML = `<tr><td colspan="7" class="table-message">No restoration attempts have been recorded.</td></tr>`;
    return;
  }
  body.innerHTML = items.map(item => `
    <tr>
      <td class="table-id">#${escapeHtml(item.restore_id)}</td>
      <td>#${escapeHtml(item.backup_id)}<span class="table-secondary">${escapeHtml(item.file_name || "")}</span></td>
      <td>${escapeHtml(item.target_database)}</td>
      <td>${escapeHtml(formatDateTime(item.restored_at))}</td>
      <td>${escapeHtml(item.restored_by || "—")}</td>
      <td>${escapeHtml(formatDuration(item.duration_seconds))}</td>
      <td>${statusBadge(item.status)}</td>
    </tr>`).join("");
}

async function submitRestore(event) {
  event.preventDefault();
  const selected = $("#restoreBackupSelect").selectedOptions[0];
  const backupId = $("#restoreBackupSelect").value;
  const fileName = selected ? selected.dataset.file : "";
  const target = $("#restoreTargetDatabase").value.trim();
  const confirmed = $("#restoreConfirm").checked;
  const resultBox = $("#restoreResult");

  if (!backupId || !fileName || !target || !confirmed) {
    resultBox.className = "inline-result is-error";
    resultBox.textContent = "Select a backup, enter a destination database and confirm that it is empty.";
    return;
  }

  const finalConfirm = window.confirm(`Restore ${fileName} into ${target}? The destination must already exist and be empty. BackupVault will refuse a non-empty or protected database.`);
  if (!finalConfirm) return;

  const button = $("#restoreSubmitButton");
  button.disabled = true;
  button.textContent = "Restoring…";
  resultBox.className = "inline-result";
  resultBox.textContent = "Restoration is running. Keep this page open until it finishes.";

  try {
    const result = await apiRequest("/api/restores", {
      method: "POST",
      body: JSON.stringify({ file_name: fileName, target_database: target, confirm: true })
    });
    if (String(result.status).toUpperCase() === "SUCCESS") {
      resultBox.className = "inline-result is-success";
      resultBox.textContent = `Restore #${result.restore_id} completed in ${formatDuration(result.duration_seconds)}.`;
      showToast("Database restoration completed.", "success");
      $("#restoreConfirm").checked = false;
      await loadRecovery();
    } else {
      resultBox.className = "inline-result is-error";
      resultBox.textContent = `Restore did not complete: ${result.error || "Check the restore history and backend log."}`;
      showToast("Restoration did not complete.", "error");
      await loadRecovery();
    }
  } catch (error) {
    resultBox.className = "inline-result is-error";
    resultBox.textContent = `Restore could not start: ${error.message}`;
    showToast(`Restore could not start: ${error.message}`, "error");
  } finally {
    button.disabled = false;
    button.textContent = "Restore selected backup";
  }
}

async function loadAlerts() {
  const body = $("#alertRows");
  body.innerHTML = `<tr><td colspan="7" class="table-message">Loading email alert history…</td></tr>`;
  try {
    const result = await apiRequest("/api/alerts?limit=200");
    state.alerts = result.items || [];
    const counts = { BACKUP_FAILED: 0, RESTORE_TEST_FAILED: 0, NO_BACKUP_48H: 0, STORAGE_HIGH: 0 };
    state.alerts.forEach(alert => {
      if (Object.prototype.hasOwnProperty.call(counts, alert.alert_type)) counts[alert.alert_type] += 1;
    });
    $("#alertBackupFailed").textContent = counts.BACKUP_FAILED;
    $("#alertRestoreFailed").textContent = counts.RESTORE_TEST_FAILED;
    $("#alertNoBackup").textContent = counts.NO_BACKUP_48H;
    $("#alertStorageHigh").textContent = counts.STORAGE_HIGH;
    $("#alertRecordCount").textContent = `${state.alerts.length} recent record(s)`;

    if (!state.alerts.length) {
      body.innerHTML = `<tr><td colspan="7" class="table-message">No email alerts have been recorded.</td></tr>`;
    } else {
      body.innerHTML = state.alerts.map(alert => `
        <tr>
          <td class="table-id">#${escapeHtml(alert.alert_id)}</td>
          <td>${escapeHtml(formatDateTime(alert.created_at))}</td>
          <td>${escapeHtml(String(alert.alert_type || "Alert").replace(/_/g, " "))}</td>
          <td>${alert.backup_id ? `#${escapeHtml(alert.backup_id)}` : "—"}</td>
          <td><span class="error-details" title="${escapeHtml(alert.message)}">${escapeHtml(alert.message)}</span></td>
          <td>${escapeHtml(alert.sent_to_email || "—")}</td>
          <td>${statusBadge(Number(alert.is_sent) === 1 || alert.is_sent === true ? "SENT" : "PENDING")}</td>
        </tr>`).join("");
    }
    setConnection(true);
  } catch (error) {
    body.innerHTML = `<tr><td colspan="7" class="table-message">Alert history could not be loaded: ${escapeHtml(error.message)}</td></tr>`;
    setConnection(false);
  }
}

function humaniseCron(expression) {
  const cron = String(expression || "").trim();
  if (cron === "0 2 * * *") return "Every day at 2:00 AM";
  if (cron === "0 */6 * * *") return "Every six hours";
  if (!cron) return "Not configured";
  return `Cron schedule: ${cron}`;
}

async function loadSchedule() {
  try {
    const schedule = await apiRequest("/api/schedule");
    state.schedule = schedule;
    const schedulerRunning = schedule.scheduler_running === true;
    const enabled = schedule.is_enabled !== false;
    const statusText = !enabled ? "DISABLED" : schedulerRunning ? "RUNNING" : "NOT RUNNING";
    $("#scheduleRuntimeStatus").className = `status-badge ${!enabled ? "status-neutral" : schedulerRunning ? "status-pass" : "status-fail"}`;
    $("#scheduleRuntimeStatus").textContent = statusText;
    $("#scheduleHumanText").textContent = humaniseCron(schedule.cron_expression);
    $("#scheduleCron").textContent = schedule.cron_expression || "Not configured";
    $("#scheduleDescription").textContent = !enabled
      ? "The saved schedule is marked as disabled."
      : schedulerRunning
        ? "The scheduler is running and the backup job is registered."
        : "The API is available, but the background scheduler is not running.";
    $("#scheduleNextRun").textContent = schedule.next_run_at ? formatDateTime(schedule.next_run_at) : "Not available";
    $("#scheduleTimezone").textContent = `Timezone: ${schedule.timezone || "Not configured"}`;
    $("#settingTimezone").textContent = schedule.timezone || "—";
    $("#settingRetention").textContent = schedule.retention_days == null ? "—" : `${schedule.retention_days} days`;
    $("#settingAlertInterval").textContent = schedule.alert_monitor_interval_minutes == null ? "—" : `${schedule.alert_monitor_interval_minutes} minutes`;
    $("#settingNoBackup").textContent = schedule.no_backup_alert_hours == null ? "—" : `${schedule.no_backup_alert_hours} hours`;
    $("#settingStorageThreshold").textContent = schedule.storage_alert_threshold_percent == null ? "—" : `${schedule.storage_alert_threshold_percent}%`;
    $("#settingUpdated").textContent = formatDateTime(schedule.updated_at);
    setConnection(true);
  } catch (error) {
    $("#scheduleHumanText").textContent = "Schedule information unavailable";
    $("#scheduleCron").textContent = "—";
    $("#scheduleRuntimeStatus").className = "status-badge status-neutral";
    $("#scheduleRuntimeStatus").textContent = "UNKNOWN";
    $("#scheduleDescription").textContent = error.message;
    setConnection(false);
  }
}

function renderCliGuide() {
  const box = $("#cliCommandList");
  if (box.dataset.rendered === "true") return;
  box.innerHTML = CLI_COMMANDS.map((item, index) => `
    <article class="cli-command-card">
      <h3>${escapeHtml(item.title)}</h3>
      <p>${escapeHtml(item.description)}</p>
      <div class="cli-command-row"><pre class="cli-code"><code>${escapeHtml(item.command)}</code></pre><button class="small-button" type="button" data-action="copy-command" data-index="${index}">Copy</button></div>
    </article>`).join("");
  box.dataset.rendered = "true";
}

async function refreshCurrentData() {
  if (state.page === "overview") return loadOverview();
  if (state.page === "backups") return loadBackups();
  if (state.page === "recovery") return loadRecovery();
  if (state.page === "alerts") return loadAlerts();
  if (state.page === "schedule") return loadSchedule();
  if (state.page === "cli") return showToast("The command guide is up to date.");
}

async function handleActionClick(event) {
  const button = event.target.closest("[data-action]");
  if (!button) return;
  const action = button.dataset.action;
  const id = Number(button.dataset.id);
  if (action === "details") await openBackupDetails(id);
  if (action === "verify") await verifyBackup(id);
  if (action === "test") await runRestoreTest(id);
  if (action === "use-for-restore") {
    $("#backupDetailsDialog").close();
    setPage("recovery");
    await loadRecovery();
    $("#restoreBackupSelect").value = String(id);
    $("#restoreTargetDatabase").focus();
  }
  if (action === "copy-command") {
    const command = CLI_COMMANDS[Number(button.dataset.index)]?.command;
    if (!command) return;
    try {
      await navigator.clipboard.writeText(command);
      showToast("Command copied.", "success");
    } catch (_) {
      showToast("Clipboard access was blocked. Select and copy the command manually.", "error");
    }
  }
}

function bindEvents() {
  $$('[data-page]').forEach(button => button.addEventListener("click", () => setPage(button.dataset.page)));
  $$('[data-page-link]').forEach(link => link.addEventListener("click", event => {
    event.preventDefault();
    setPage(link.dataset.pageLink);
  }));
  $("#createBackupButton").addEventListener("click", createBackup);
  $("#refreshButton").addEventListener("click", refreshCurrentData);
  $("#applyBackupFilters").addEventListener("click", refreshBackupFilters);
  $("#clearBackupFilters").addEventListener("click", () => {
    ["backupDatabaseFilter", "backupStatusFilter", "backupCreatedByFilter", "backupFromDate", "backupToDate", "backupSearch"].forEach(id => { $(`#${id}`).value = ""; });
    state.backupLimit = 100;
    refreshBackupFilters();
  });
  ["backupDatabaseFilter", "backupStatusFilter", "backupCreatedByFilter"].forEach(id => {
    $(`#${id}`).addEventListener("change", () => {
      state.filteredBackups = applyClientBackupFilters(state.backups);
      renderBackupRows(state.filteredBackups);
      $("#backupRecordCount").textContent = `${state.filteredBackups.length} shown`;
    });
  });
  $("#backupSearch").addEventListener("input", () => {
    state.filteredBackups = applyClientBackupFilters(state.backups);
    renderBackupRows(state.filteredBackups);
    $("#backupRecordCount").textContent = `${state.filteredBackups.length} shown`;
  });
  $("#loadMoreBackups").addEventListener("click", async () => {
    state.backupLimit = Math.min(state.backupLimit + 100, 500);
    await loadBackups();
  });
  $("#restoreForm").addEventListener("submit", submitRestore);
  $("#refreshAlertsButton").addEventListener("click", loadAlerts);
  document.addEventListener("click", handleActionClick);
  $$('[data-close-dialog]').forEach(button => button.addEventListener("click", () => $("#backupDetailsDialog").close()));
  $("#backupDetailsDialog").addEventListener("click", event => {
    if (event.target === $("#backupDetailsDialog")) $("#backupDetailsDialog").close();
  });
}

async function initialise() {
  bindEvents();
  renderCliGuide();
  const requestedPage = window.location.hash.replace(/^#/, "");
  if (PAGE_META[requestedPage]) setPage(requestedPage, false);
  else await loadOverview();
  window.setInterval(() => {
    if (state.page === "overview") loadOverview();
  }, 30000);
}

document.addEventListener("DOMContentLoaded", initialise);
