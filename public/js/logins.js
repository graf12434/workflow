// Історія входів (v3.10): кнопка в шапці журналу лише для CHIEF. Дані — з функцій бази
// (sql/supabase-add-login-history.sql); хто бачить — вирішує база, не сайт.
import { db, $, escapeHtml, icon, openLayerEl } from "./core.js";

const ROLE_LABELS = { admin: "Адмін", operator: "Оператор", viewer: "Перегляд", senior: "ТГр" };

let rows = [];
let who = "";

const when = (value) =>
  value
    ? new Date(value).toLocaleString("uk-UA", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" })
    : "—";

// Короткий опис пристрою з рядка браузера
export function deviceLabel(agent = "") {
  const ua = String(agent || "");
  if (!ua) return "Невідомий пристрій";
  const os =
    (/Android/i.test(ua) && "Android") ||
    (/iPhone/i.test(ua) && "iPhone") ||
    (/iPad/i.test(ua) && "iPad") ||
    (/Windows/i.test(ua) && "Windows") ||
    (/Mac OS X|Macintosh/i.test(ua) && "Mac") ||
    (/Linux/i.test(ua) && "Linux") ||
    "";
  const browser =
    (/Edg(e|A|iOS)?\//.test(ua) && "Edge") ||
    (/OPR\/|Opera/.test(ua) && "Opera") ||
    (/SamsungBrowser/.test(ua) && "Samsung") ||
    (/Firefox|FxiOS/.test(ua) && "Firefox") ||
    (/Chrome|CriOS/.test(ua) && "Chrome") ||
    (/Safari/.test(ua) && "Safari") ||
    "";
  return [os, browser].filter(Boolean).join(" · ") || "Інший пристрій";
}

function mount() {
  $("userRole").insertAdjacentHTML(
    "beforebegin",
    `<button id="loginsButton" class="msg-button" type="button" aria-label="Історія входів" title="Історія входів">${icon("history", 18)}</button>`
  );
  document.body.insertAdjacentHTML(
    "beforeend",
    `<div id="loginsLayer" class="layer layer--center" hidden>
      <div class="dialog msg-dialog logins-dialog" role="dialog" aria-modal="true" aria-labelledby="loginsTitle">
        <header class="drawer-head">
          <h2 id="loginsTitle">Історія входів</h2>
          <button class="icon-button" type="button" data-close-layer aria-label="Закрити">${icon("close")}</button>
        </header>
        <nav id="loginsUsers" class="msg-tabs" aria-label="Користувачі"></nav>
        <div id="loginsBody" class="msg-body"></div>
      </div>
    </div>`
  );
  $("loginsButton").addEventListener("click", open);
  $("loginsUsers").addEventListener("click", (event) => {
    const button = event.target.closest("[data-user]");
    if (!button) return;
    who = button.dataset.user;
    render();
  });
}

function render() {
  const users = new Map();
  rows.forEach((row) => {
    if (!users.has(row.user_id)) users.set(row.user_id, { name: row.display_name || "Без позивного", count: 0, last: row.signed_in_at });
    users.get(row.user_id).count += 1;
  });
  const chip = (id, label, count) =>
    `<button type="button" class="msg-tab${who === id ? " is-current" : ""}" data-user="${id}">${escapeHtml(label)} <span class="logins-count">${count}</span></button>`;
  $("loginsUsers").innerHTML =
    chip("", "Усі", rows.length) + [...users].map(([id, user]) => chip(id, user.name, user.count)).join("");

  const shown = who ? rows.filter((row) => row.user_id === who) : rows;
  $("loginsBody").innerHTML = shown.length
    ? `<ul class="logins-list">${shown
        .map(
          (row) => `
          <li class="logins-item${row.aal === "aal2" ? "" : " is-weak"}">
            <div class="logins-main">
              <b>${escapeHtml(row.display_name || "Без позивного")}</b>
              <span class="logins-role">${escapeHtml(ROLE_LABELS[row.role] || row.role || "")}</span>
              ${row.active ? '<span class="logins-tag is-active">активний</span>' : ""}
              ${row.aal === "aal2" ? "" : '<span class="logins-tag is-weak" title="Пароль введено, код з телефона — ні">без коду</span>'}
            </div>
            <div class="logins-time">
              <span>Вхід <time>${when(row.signed_in_at)}</time></span>
              <span>Активність <time>${when(row.last_seen_at)}</time></span>
            </div>
            <div class="logins-device">
              <span title="${escapeHtml(row.user_agent || "")}">${escapeHtml(deviceLabel(row.user_agent))}</span>
              <span class="logins-ip">IP ${escapeHtml(row.ip || "—")}</span>
            </div>
          </li>`
        )
        .join("")}</ul>`
    : '<p class="empty-state">Входів ще не записано.</p>';
}

async function open() {
  openLayerEl($("loginsLayer"));
  $("loginsUsers").innerHTML = "";
  $("loginsBody").innerHTML = '<p class="empty-state">Завантаження…</p>';
  const { data, error } = await db.rpc("get_login_history");
  if (error) {
    $("loginsBody").innerHTML = `<p class="empty-state">Не вдалося завантажити: ${escapeHtml(error.message)}</p>`;
    return;
  }
  rows = data || [];
  if (who && !rows.some((row) => row.user_id === who)) who = "";
  render();
}

// Кнопка з'являється, лише якщо база підтвердила: це CHIEF
export async function initLogins() {
  if (!db) return;
  const { data, error } = await db.rpc("can_view_logins");
  if (error || data !== true) return;
  mount();
}
