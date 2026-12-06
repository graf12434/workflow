// Сторінка старшого: довідка за тижнями й місяцями і перелік робіт (розгорнуто / переміщено).
// Дані — лише через функцію бази get_senior_works: дата, засіб, дія; без номерів і позицій,
// без неоформлених записів ("Без БР"). Див. sql/supabase-add-senior-role.sql.
import { db, $, initPage, escapeHtml, formatDate, localISO, todayISO, plural, setMessage, ACTIONS } from "./core.js";

const WORK_ACTIONS = ["deploy", "relocate"];
const MONTHS = ["Січень", "Лютий", "Березень", "Квітень", "Травень", "Червень", "Липень", "Серпень", "Вересень", "Жовтень", "Листопад", "Грудень"];

let works = [];
let period = "week";

/* ---------- Періоди ---------- */

function addDays(date, days) {
  const copy = new Date(date);
  copy.setDate(copy.getDate() + days);
  return copy;
}

function periods() {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const monday = addDays(today, -((today.getDay() + 6) % 7));
  const lastMonday = addDays(monday, -7);
  const monthStart = new Date(today.getFullYear(), today.getMonth(), 1);
  const lastMonthStart = new Date(today.getFullYear(), today.getMonth() - 1, 1);
  const monthTitle = (date) => `${MONTHS[date.getMonth()]} ${date.getFullYear()}`;
  return {
    week: { name: "Поточний тиждень", short: "Тиждень", from: localISO(monday), to: localISO(today) },
    lastweek: { name: "Минулий тиждень", short: "Мин. тиждень", from: localISO(lastMonday), to: localISO(addDays(monday, -1)) },
    month: { name: "Поточний місяць", short: monthTitle(monthStart), from: localISO(monthStart), to: localISO(today) },
    lastmonth: { name: "Минулий місяць", short: monthTitle(lastMonthStart), from: localISO(lastMonthStart), to: localISO(addDays(monthStart, -1)) },
    all: { name: "Усі", short: "Усі", from: null, to: null }
  };
}

const short = (iso) => formatDate(iso).slice(0, 5);
const rangeLabel = ({ from, to }) => (from === to ? short(from) : `${short(from)}–${short(to)}`);
const inPeriod = (work, { from, to }) => (!from || work.date >= from) && (!to || work.date <= to);

function count(list, action) {
  return list.filter((work) => work.action_type === action).length;
}

/* ---------- Довідка ---------- */

function renderSummary(all) {
  $("seniorSummary").innerHTML = ["week", "lastweek", "month", "lastmonth"]
    .map((key) => {
      const range = all[key];
      const list = works.filter((work) => inPeriod(work, range));
      return `<button type="button" class="s-card${key === period ? " is-active" : ""}" data-period="${key}" aria-pressed="${key === period}">
        <span class="s-card-head">
          <span class="s-card-name">${range.name}</span>
          <span class="s-card-range">${rangeLabel(range)}</span>
        </span>
        <span class="s-card-figures">
          ${WORK_ACTIONS.map((action) => `<span class="s-figure">
            <span class="s-figure-value">${count(list, action)}</span>
            <span class="s-figure-label">${ACTIONS[action]}</span>
          </span>`).join("")}
        </span>
      </button>`;
    })
    .join("");
}

/* ---------- Перелік ---------- */

function renderSwitch(all) {
  $("periodSwitch").innerHTML = Object.entries(all)
    .map(([key, range]) => `<button type="button" class="s-switch-option${key === period ? " is-active" : ""}" data-period="${key}" aria-pressed="${key === period}">${range.short}</button>`)
    .join("");
}

function renderList(all) {
  const range = all[period];
  const list = works.filter((work) => inPeriod(work, range));
  const deployed = count(list, "deploy");
  const relocated = count(list, "relocate");
  $("worksMeta").textContent = list.length
    ? `${range.name}${range.from ? ` (${rangeLabel(range)})` : ""}: ${list.length} ${plural(list.length, "робота", "роботи", "робіт")} — розгорнуто ${deployed}, переміщено ${relocated}`
    : "";
  $("worksBody").innerHTML = list.length
    ? list
        .map((work) => `<tr>
          <td class="s-col-date">${formatDate(work.date)}</td>
          <td>${escapeHtml(work.asset)}</td>
          <td class="s-col-action"><span class="s-action ${work.action_type}">${ACTIONS[work.action_type]}</span></td>
        </tr>`)
        .join("")
    : `<tr class="s-empty"><td colspan="3">За період «${escapeHtml(range.name)}» робіт немає.</td></tr>`;
}

function render() {
  const all = periods();
  renderSummary(all);
  renderSwitch(all);
  renderList(all);
}

document.addEventListener("click", (event) => {
  const button = event.target.closest("[data-period]");
  if (!button) return;
  period = button.dataset.period;
  render();
});

/* ---------- Нові роботи: нагадування й "Ознайомлений" ---------- */

function showNewWorks(fresh) {
  $("newWorksTitle").textContent = `${fresh.length} ${plural(fresh.length, "нова робота", "нові роботи", "нових робіт")}`;
  $("newWorksList").innerHTML = fresh
    .map((work) => `<li>
      <span class="s-alert-date">${formatDate(work.date)}</span>
      <span class="s-alert-asset">${escapeHtml(work.asset)}</span>
      <span class="s-action ${work.action_type}">${ACTIONS[work.action_type]}</span>
    </li>`)
    .join("");
  setMessage($("newWorksMessage"), "");
  $("newWorks").hidden = false;
  document.body.classList.add("has-alert");
  $("newWorksAck").focus();

  $("newWorksAck").onclick = async () => {
    $("newWorksAck").disabled = true;
    const { error } = await db.rpc("ack_senior_works", { ids: fresh.map((work) => work.id) });
    $("newWorksAck").disabled = false;
    if (error) {
      setMessage($("newWorksMessage"), `Не вдалося зберегти: ${error.message}. Спробуйте ще раз.`, true);
      return;
    }
    fresh.forEach((work) => (work.is_new = false));
    $("newWorks").hidden = true;
    document.body.classList.remove("has-alert");
  };
}

// Нагадування закривається лише кнопкою; фокус не виходить за його межі
document.addEventListener("keydown", (event) => {
  if ($("newWorks").hidden) return;
  if (event.key === "Escape") event.preventDefault();
  if (event.key === "Tab") {
    event.preventDefault();
    $("newWorksAck").focus();
  }
});

/* ---------- Завантаження ---------- */

initPage(async () => {
  const { data, error } = await db.rpc("get_senior_works");
  if (error) throw error;
  works = (data || []).filter((work) => WORK_ACTIONS.includes(work.action_type));
  const now = new Date();
  $("seniorAsOf").textContent = `Станом на ${formatDate(todayISO())}, ${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
  render();
  const fresh = works.filter((work) => work.is_new);
  if (fresh.length) showNewWorks(fresh);
}).catch((error) => setMessage($("pageMessage"), error.message, true));
