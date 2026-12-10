// Журнал подій: зведення, таблиця подій з фільтрами, де стоять засоби, роботи за тиждень.
import {
  db, state, $, can, initPage, load, escapeHtml, formatDate, parseDate, localISO, plural, icon,
  setMessage, ACTIONS, HISTORY_ACTIONS, devicesFor, deployedNow, actionPill, loadDisplayNames,
  openLayerEl, repairWatch, daysLabel, REPAIR_OVERDUE_DAYS, docLabel, syncDeviceStatus,
  devicesWithoutDoc, deployRecord
} from "./core.js";
import { openEventForm } from "./event-form.js";
import { initMessages } from "./messages.js";
import { initLogins } from "./logins.js";

const WEEKDAYS = ["Нд", "Пн", "Вт", "Ср", "Чт", "Пт", "Сб"];
const AREAS_SHOWN = 6;

const filters = {
  search: $("searchInput"),
  action: $("actionFilter"),
  from: $("fromDate"),
  to: $("toDate")
};

filters.action.insertAdjacentHTML(
  "beforeend",
  Object.entries(ACTIONS).map(([value, label]) => `<option value="${value}">${label}</option>`).join("") +
    '<option value="nobr">Лише «Без БР»</option>'
);

function filteredRecords() {
  const query = filters.search.value.trim().toLowerCase();
  const action = filters.action.value;
  const from = filters.from.value ? parseDate(filters.from.value) : null;
  const to = filters.to.value ? parseDate(filters.to.value) : null;

  return state.records.filter((record) => {
    const date = parseDate(record.date);
    const text = [record.asset, record.name, record.serial_number, record.area, record.note, record.doc_number].join(" ").toLowerCase();
    return (
      (!query || text.includes(query)) &&
      (!action || (action === "nobr" ? record.no_br : record.action_type === action)) &&
      (!from || date >= from) &&
      (!to || date <= to)
    );
  });
}

/* ---------- Зведення ---------- */

function weekStats() {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const days = Array.from({ length: 7 }, (_, index) => {
    const date = new Date(today);
    date.setDate(date.getDate() - (6 - index));
    const key = localISO(date);
    return { date, key, count: state.records.filter((record) => record.date === key).length };
  });
  const keys = new Set(days.map((day) => day.key));
  const weekRecords = state.records.filter((record) => keys.has(record.date));
  return { days, weekRecords };
}

function renderSummary() {
  const equipment = state.equipment;
  const inService = equipment.filter((item) => item.status === "in_formation").length;
  const inRepair = equipment.filter((item) => item.status === "repair").length;
  const deployed = deployedNow();
  const areaCount = new Set(deployed.map((record) => record.area)).size;
  const { days, weekRecords } = weekStats();

  $("kpiTotal").textContent = equipment.length;
  $("kpiTotalSub").textContent = `${inRepair} у ремонті`;
  $("kpiInService").textContent = inService;
  $("kpiInServiceSub").textContent = equipment.length
    ? `${Math.round((inService / equipment.length) * 100)}% засобів`
    : "немає засобів";
  $("kpiDeployed").textContent = deployed.length;
  $("kpiDeployedSub").textContent = areaCount
    ? `у ${areaCount} ${plural(areaCount, "районі", "районах", "районах")}`
    : "жоден не розгорнутий";
  renderNoBr();
  renderNoDoc();

  const last = state.records[0];
  $("journalSummary").textContent = last
    ? `${state.records.length} ${plural(state.records.length, "запис", "записи", "записів")} · останній ${formatDate(last.date)}, ${last.asset} — ${last.area}`
    : "Записів ще немає";

  renderAreas(deployed);
  renderWeek(days, weekRecords);
}

function renderAreas(deployed) {
  const byArea = [...deployed.reduce((map, record) => {
    const area = record.area || "—";
    return map.set(area, (map.get(area) || 0) + 1);
  }, new Map()).entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "uk"));

  $("areasMeta").textContent = deployed.length
    ? `${deployed.length} ${plural(deployed.length, "засіб", "засоби", "засобів")}`
    : "";

  if (!byArea.length) {
    $("deployAreas").innerHTML = '<li class="stat-empty">Жоден засіб зараз не розгорнутий</li>';
    return;
  }

  const shown = byArea.slice(0, AREAS_SHOWN);
  const rest = byArea.slice(AREAS_SHOWN);
  const max = shown[0][1];
  const rows = shown.map(
    ([area, count]) => `
      <li class="deploy-area">
        <span class="deploy-area-name" title="${escapeHtml(area)}">${escapeHtml(area)}</span>
        <b>${count}</b>
        <span class="deploy-area-bar"><span style="--value: ${(count / max) * 100}%"></span></span>
      </li>`
  );
  if (rest.length) {
    const restCount = rest.reduce((sum, [, count]) => sum + count, 0);
    rows.push(`
      <li class="deploy-area deploy-area--rest">
        <span class="deploy-area-name">Ще ${rest.length} ${plural(rest.length, "район", "райони", "районів")}</span>
        <b>${restCount}</b>
      </li>`);
  }
  $("deployAreas").innerHTML = rows.join("");
}

function renderWeek(days, weekRecords) {
  $("weekMeta").textContent = `${weekRecords.length} ${plural(weekRecords.length, "подія", "події", "подій")}`;
  const max = Math.max(1, ...days.map((day) => day.count));
  $("activityChart").innerHTML = days
    .map(
      (day, index) => `
      <div class="activity-col${index === 6 ? " is-today" : ""}${day.count ? "" : " is-empty"}" title="${formatDate(day.key)}: ${day.count}">
        <span class="activity-value">${day.count}</span>
        <span class="activity-bar" style="--value: ${day.count / max}"></span>
        <span class="activity-day">${WEEKDAYS[day.date.getDay()]}</span>
      </div>`
    )
    .join("");

  const counts = Object.keys(ACTIONS)
    .map((key) => [key, weekRecords.filter((record) => record.action_type === key).length])
    .filter(([, count]) => count);
  $("actionChips").innerHTML = counts.length
    ? counts.map(([key, count]) => `<span class="action-pill ${key}">${ACTIONS[key]} · ${count}</span>`).join("")
    : '<span class="stat-empty">Немає робіт за тиждень</span>';
}

/* ---------- Таблиця ---------- */

function serialCell(record) {
  const matches = devicesFor(record.asset, record.serial_number);
  const serial = escapeHtml(record.serial_number);
  return matches.length === 1
    ? `<a class="cell-link" href="./assets.html?device=${encodeURIComponent(matches[0].id)}" title="Картка засобу">${serial}</a>`
    : serial;
}

function renderRecords() {
  const rows = filteredRecords();
  const total = state.records.length;
  $("journalCount").textContent = rows.length === total ? `${total}` : `${rows.length} з ${total}`;

  if (!rows.length) {
    $("recordsBody").innerHTML = `<tr><td colspan="6" class="empty-state">${total ? "Нічого не знайдено за цими фільтрами" : "Записів ще немає"}</td></tr>`;
    return;
  }

  $("recordsBody").innerHTML = rows
    .map(
      (record) => `<tr${record.no_br ? ' class="is-nobr"' : ""}>
        <td class="num">${formatDate(record.date)}</td>
        <td class="cell-asset"><span class="cell-strong">${escapeHtml(record.asset)}</span><span class="cell-sub">№ ${serialCell(record)}</span></td>
        <td><span class="cell-type">${escapeHtml(record.name)}</span><span class="cell-sub">${escapeHtml(record.area)}</span></td>
        <td>${actionPill(record.action_type)}${record.no_br ? '<span class="nobr-stamp">Без БР</span>' : ""}</td>
        <td class="note-cell" title="${escapeHtml(record.note || "")}">${escapeHtml(record.note || "")}</td>
        <td class="col-actions">
          <div class="row-actions">
            ${can("edit") ? `<button class="icon-button" type="button" title="Редагувати" aria-label="Редагувати" data-edit="${record.id}">${icon("edit")}</button>` : ""}
            <button class="icon-button doc-button${docLabel(record) ? " has-doc" : ""}" type="button" title="Документ" aria-label="Документ" aria-expanded="false" data-doc="${record.id}">${icon("doc")}</button>
            <button class="icon-button" type="button" title="Історія змін" aria-label="Історія змін" data-history="${record.id}">${icon("info")}</button>
            ${can("delete") ? `<button class="icon-button danger" type="button" title="Видалити" aria-label="Видалити" data-delete="${record.id}">${icon("close")}</button>` : ""}
          </div>
        </td>
      </tr>`
    )
    .join("");
}

// У зведенні — найважливіші два рядки, решта — посиланням
const OVERVIEW_SHOWN = 2;

// Засоби в ремонті — перед очима, щоб не забути відмітити повернення
function renderRepairs() {
  const items = repairWatch();
  $("repairWatch").hidden = !items.length;
  if (!items.length) return;
  const overdue = items.filter((item) => item.overdue).length;
  $("repairTotal").textContent = items.length;
  $("repairMeta").textContent = overdue ? `${overdue} довше ${REPAIR_OVERDUE_DAYS} дн.` : "";
  const rows = items
    .slice(0, OVERVIEW_SHOWN)
    .map(({ device, event, since, days, overdue: late }) => {
      const where = event ? [event.name, event.area].filter(Boolean).map(escapeHtml).join(" · ") : "";
      const details = [
        `№ ${escapeHtml(device.serial_number)}`,
        since ? `з ${formatDate(since)}` : "",
        where || (event ? "" : "без події в журналі")
      ].filter(Boolean).join(" · ");
      const count = since ? `${days} дн.` : "? дн.";
      return `<li class="repair-item${late ? " is-overdue" : ""}" title="${escapeHtml(device.name)} — ${since ? daysLabel(days) : "дата невідома"} у ремонті · ${details}">
        <span class="repair-count">${count}</span>
        <span class="repair-main">
          <a class="repair-name" href="./assets.html?device=${encodeURIComponent(device.id)}">${escapeHtml(device.name)}</a>
          <span class="repair-sub">№ ${escapeHtml(device.serial_number)}</span>
        </span>
        ${can("create") ? `<button class="repair-return" type="button" data-return="${device.id}" title="Засіб повернувся: подія «Повернуто з ремонту», стан — склад роти">Повернуто</button>` : ""}
      </li>`;
    });
  if (items.length > OVERVIEW_SHOWN) {
    rows.push(`<li class="ov-more"><a href="./assets.html?status=repair">і ще ${items.length - OVERVIEW_SHOWN} — усі в ремонті</a></li>`);
  }
  $("repairList").innerHTML = rows.join("");
}

// Неофіційні записи ("Без БР") — на видноті, доки їх не оформлять
const NOBR_SHOWN = OVERVIEW_SHOWN;

// В строю без документа (№ і дата) — крім засобів з позначкою "Не потребує документа"
function renderNoDoc() {
  const items = devicesWithoutDoc().sort((a, b) => a.name.localeCompare(b.name, "uk"));
  $("noDocCard").classList.toggle("is-alert", items.length > 0);
  $("kpiNoDoc").textContent = items.length;
  $("noDocShow").hidden = !items.length;
  if (!items.length) {
    $("noDocList").innerHTML = '<li class="nobr-done">У всіх засобів у строю є документ</li>';
    return;
  }
  const shown = items.slice(0, NOBR_SHOWN).map((device) => `
    <li><button type="button" class="nobr-item" data-nodoc="${device.id}" title="${deployRecord(device) ? "Відкрити запис розгортання" : "Немає запису розгортання — відкрити картку засобу"}">
      <span class="nobr-item-text">${escapeHtml(device.name)} · № ${escapeHtml(device.serial_number)}</span>
    </button></li>`);
  if (items.length > NOBR_SHOWN) shown.push(`<li class="ov-more">і ще ${items.length - NOBR_SHOWN} — <a href="./assets.html?doc=missing">усі</a></li>`);
  $("noDocList").innerHTML = shown.join("");
}

function renderNoBr() {
  const items = state.records
    .filter((record) => record.no_br)
    .sort((a, b) => `${a.date} ${a.created_at}`.localeCompare(`${b.date} ${b.created_at}`));
  $("noBrCard").classList.toggle("is-alert", items.length > 0);
  $("kpiNoBr").textContent = items.length;
  $("noBrShow").hidden = !items.length;
  if (!items.length) {
    $("noBrList").innerHTML = '<li class="nobr-done">Усі записи оформлені</li>';
    return;
  }
  const shown = items.slice(0, NOBR_SHOWN).map((record) => `
    <li><button type="button" class="nobr-item" data-nobr="${record.id}" title="Відкрити запис">
      <span class="num">${formatDate(record.date).slice(0, 5)}</span>
      <span class="nobr-item-text">${escapeHtml(record.asset)} · ${escapeHtml(ACTIONS[record.action_type] || record.action_type)}</span>
    </button></li>`);
  if (items.length > NOBR_SHOWN) shown.push(`<li class="ov-more">і ще ${items.length - NOBR_SHOWN}</li>`);
  $("noBrList").innerHTML = shown.join("");
}

function render() {
  renderRepairs();
  renderSummary();
  renderRecords();
}

/* ---------- Дії ---------- */

function saved(text) {
  setMessage($("pageMessage"), text);
  render();
}

async function deleteRecord(id) {
  const record = state.records.find((item) => item.id === id);
  if (!record || !window.confirm(`Видалити запис ${formatDate(record.date)} · ${record.asset} · ${record.area}?`)) return;
  const { error } = await db.from("workflow_records").delete().eq("id", id);
  if (error) {
    setMessage($("pageMessage"), error.message, true);
    return;
  }
  await load("records");
  // Стан засобу повертається за попереднім записом
  let warning = "";
  try {
    if (await syncDeviceStatus(record)) await load("equipment");
  } catch (syncError) {
    warning = ` Стан засобу не оновився: ${syncError.message}`;
  }
  saved("Запис видалено." + warning);
}

async function openHistory(id) {
  const list = $("historyList");
  list.innerHTML = '<p class="empty-state">Завантаження…</p>';
  openLayerEl($("historyLayer"));

  const { data, error } = await db
    .from("workflow_records_history")
    .select("action, changed_at, changed_by")
    .eq("record_id", id)
    .order("changed_at", { ascending: true });

  if (error || !data?.length) {
    list.innerHTML = `<p class="empty-state">${escapeHtml(error ? error.message : "Історію не знайдено.")}</p>`;
    return;
  }

  const names = await loadDisplayNames(data.map((entry) => entry.changed_by));
  list.innerHTML = data
    .map((entry) => {
      const who = entry.changed_by ? names.get(entry.changed_by) || "Користувач без позивного" : "Невідомий користувач";
      return `
        <div class="history-entry">
          <div class="history-entry-head">
            <span class="action-pill ${entry.action}">${escapeHtml(HISTORY_ACTIONS[entry.action] || entry.action)}</span>
            <time>${escapeHtml(new Date(entry.changed_at).toLocaleString("uk-UA"))}</time>
          </div>
          <div class="history-entry-user">${escapeHtml(who)}</div>
        </div>`;
    })
    .join("");
}

/* ---------- Документ запису: спливаюча плашка ---------- */

const docPop = document.createElement("div");
docPop.className = "doc-pop";
docPop.setAttribute("role", "status");
docPop.hidden = true;
document.body.append(docPop);
let docOwner = null;

function closeDocPop() {
  if (docPop.hidden) return;
  docPop.hidden = true;
  docOwner?.setAttribute("aria-expanded", "false");
  docOwner = null;
}

function toggleDocPop(button, record) {
  const same = docOwner === button;
  closeDocPop();
  if (same || !record) return;
  const label = docLabel(record);
  docPop.innerHTML = label
    ? `<span class="doc-pop-label">Документ</span><b>${escapeHtml(label)}</b>`
    : '<span class="doc-pop-label">Документ</span><span class="doc-pop-empty">не вказано</span>';
  docPop.hidden = false;
  const box = button.getBoundingClientRect();
  const width = docPop.offsetWidth;
  docPop.style.left = `${Math.max(8, Math.min(box.right - width, window.innerWidth - width - 8))}px`;
  const below = box.bottom + 6;
  docPop.style.top = `${below + docPop.offsetHeight > window.innerHeight - 8 ? box.top - docPop.offsetHeight - 6 : below}px`;
  docOwner = button;
  button.setAttribute("aria-expanded", "true");
}

document.addEventListener("click", (event) => {
  if (!docPop.hidden && !event.target.closest(".doc-pop, [data-doc]")) closeDocPop();
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !docPop.hidden) {
    const owner = docOwner;
    closeDocPop();
    owner?.focus();
  }
});
window.addEventListener("resize", closeDocPop);
window.addEventListener("scroll", closeDocPop, true);

$("recordsBody").addEventListener("click", (event) => {
  const button = event.target.closest("button");
  if (!button) return;
  const { edit, history, delete: remove, doc } = button.dataset;
  if (doc) toggleDocPop(button, state.records.find((item) => item.id === doc));
  if (edit) openEventForm({ record: state.records.find((item) => item.id === edit), saved });
  if (history) openHistory(history);
  if (remove) deleteRecord(remove);
});

$("repairList").addEventListener("click", (event) => {
  const button = event.target.closest("[data-return]");
  if (!button) return;
  const device = state.equipment.find((item) => item.id === button.dataset.return);
  if (device) openEventForm({ device, action: "returned", saved });
});

$("noBrList").addEventListener("click", (event) => {
  const id = event.target.closest("[data-nobr]")?.dataset.nobr;
  const record = id && state.records.find((item) => item.id === id);
  if (!record) return;
  if (can("edit")) openEventForm({ record, saved });
  else showNoBrInTable();
});

// Є запис розгортання і право редагувати — відкриваємо його; інакше — картку засобу
$("noDocList").addEventListener("click", (event) => {
  const id = event.target.closest("[data-nodoc]")?.dataset.nodoc;
  const device = id && state.equipment.find((item) => item.id === id);
  if (!device) return;
  const record = deployRecord(device);
  if (record && can("edit")) openEventForm({ record, saved });
  else window.location.href = `./assets.html?device=${encodeURIComponent(device.id)}`;
});

function showNoBrInTable() {
  filters.action.value = "nobr";
  renderRecords();
  $("journalTitle").scrollIntoView({ behavior: "smooth", block: "start" });
}

$("noBrShow").addEventListener("click", showNoBrInTable);

$("newEventButton").addEventListener("click", () => openEventForm({ saved }));
Object.values(filters).forEach((input) => input.addEventListener("input", renderRecords));

initPage(async () => {
  await load("records", "equipment", "assets", "areas");
  render();
  initMessages();
  initLogins();
});
