// Повідомлення між адмінами (v3.10): кнопка в шапці журналу, вікно "Нові / Написати / Вхідні /
// Надіслані". Адресат тисне "Прийняв"; відправник бачить, хто ознайомився, і тисне "Добре".
// Усе — через функції бази (sql/supabase-add-messages.sql), напряму таблиці не читаються.
import { db, $, can, escapeHtml, icon, setMessage, loadDisplayNames, openLayerEl, closeLayer } from "./core.js";

const TABS = { fresh: "Нові", compose: "Написати", inbox: "Вхідні", sent: "Надіслані" };
const MAX_LENGTH = 2000;

const data = { rows: [], admins: [], names: new Map() };
let tab = "compose";
let busy = false;

const when = (value) =>
  new Date(value).toLocaleString("uk-UA", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
const who = (id) => data.names.get(id) || "Без позивного";

/* ---------- Розмітка ---------- */

function mountButton() {
  $("userRole").insertAdjacentHTML(
    "beforebegin",
    `<button id="msgButton" class="msg-button" type="button" aria-label="Повідомлення" title="Повідомлення">
      ${icon("mail", 18)}<span id="msgBadge" class="msg-badge" hidden></span>
    </button>`
  );
  document.body.insertAdjacentHTML(
    "beforeend",
    `<div id="msgLayer" class="layer layer--center" hidden>
      <div class="dialog msg-dialog" role="dialog" aria-modal="true" aria-labelledby="msgTitle">
        <header class="drawer-head">
          <h2 id="msgTitle">Повідомлення</h2>
          <button class="icon-button" type="button" data-close-layer aria-label="Закрити">${icon("close")}</button>
        </header>
        <nav id="msgTabs" class="msg-tabs" role="tablist"></nav>
        <div id="msgBody" class="msg-body"></div>
      </div>
    </div>`
  );
  $("msgButton").addEventListener("click", () => openMessages());
  $("msgTabs").addEventListener("click", (event) => {
    const button = event.target.closest("[data-tab]");
    if (button) showTab(button.dataset.tab);
  });
  $("msgBody").addEventListener("click", onBodyClick);
  $("msgBody").addEventListener("submit", onSend);
  $("msgBody").addEventListener("input", (event) => {
    if (event.target.id === "msgText") $("msgCount").textContent = `${event.target.value.length} / ${MAX_LENGTH}`;
  });
}

/* ---------- Дані ---------- */

async function fetchMessages() {
  const { data: rows, error } = await db.rpc("get_my_messages");
  if (error) throw error;
  data.rows = rows || [];
  const ids = data.rows.flatMap((row) => [row.sender_id, row.recipient_id]);
  data.names = new Map([...data.names, ...(await loadDisplayNames(ids))]);
}

async function fetchAdmins() {
  const { data: rows, error } = await db.rpc("get_message_admins");
  if (error) throw error;
  data.admins = rows || [];
  data.admins.forEach((admin) => data.names.set(admin.id, admin.display_name || "Без позивного"));
}

const pendingIn = () => data.rows.filter((row) => row.box === "in" && !row.acked_at);
const unseenAcks = () => data.rows.filter((row) => row.box === "out" && row.acked_at && !row.ack_seen_at);

// Надіслані: один рядок на повідомлення, адресати — списком
function sentMessages() {
  const byId = new Map();
  data.rows
    .filter((row) => row.box === "out")
    .forEach((row) => {
      if (!byId.has(row.id)) byId.set(row.id, { ...row, recipients: [] });
      byId.get(row.id).recipients.push(row);
    });
  return [...byId.values()];
}

function renderBadge() {
  const count = pendingIn().length + unseenAcks().length;
  const badge = $("msgBadge");
  badge.hidden = !count;
  badge.textContent = count > 9 ? "9+" : String(count);
  $("msgButton").classList.toggle("has-new", Boolean(count));
  $("msgButton").setAttribute("aria-label", count ? `Повідомлення: нових ${count}` : "Повідомлення");
}

/* ---------- Вкладки ---------- */

function renderTabs() {
  const fresh = pendingIn().length + unseenAcks().length;
  const tabs = Object.entries(TABS).filter(([key]) => key !== "fresh" || fresh);
  $("msgTabs").innerHTML = tabs
    .map(
      ([key, label]) =>
        `<button type="button" role="tab" class="msg-tab${key === tab ? " is-current" : ""}" data-tab="${key}" aria-selected="${key === tab}">
          ${label}${key === "fresh" ? ` <span class="msg-tab-count">${fresh}</span>` : ""}
        </button>`
    )
    .join("");
}

function messageText(body) {
  return `<p class="msg-text">${escapeHtml(body)}</p>`;
}

function renderFresh() {
  const incoming = pendingIn();
  const acks = unseenAcks();
  if (!incoming.length && !acks.length) return '<p class="empty-state">Нових повідомлень немає.</p>';
  return [
    ...incoming.map(
      (row) => `
        <article class="msg-card is-new">
          <header class="msg-meta"><b>Від: ${escapeHtml(who(row.sender_id))}</b><time>${when(row.created_at)}</time></header>
          ${messageText(row.body)}
          <div class="msg-actions"><button class="primary-button" type="button" data-ack="${row.id}">Прийняв</button></div>
        </article>`
    ),
    ...acks.map(
      (row) => `
        <article class="msg-card is-ack">
          <header class="msg-meta"><b>${escapeHtml(who(row.recipient_id))} ознайомився</b><time>${when(row.acked_at)}</time></header>
          <p class="msg-quote">${escapeHtml(row.body)}</p>
          <div class="msg-actions"><button class="ghost-button" type="button" data-seen="${row.id}">Добре</button></div>
        </article>`
    )
  ].join("");
}

function renderCompose() {
  if (!data.admins.length) return '<p class="empty-state">Інших адміністраторів немає — писати нікому.</p>';
  return `
    <form id="msgForm" class="msg-form" novalidate>
      <fieldset class="msg-to">
        <legend>Кому</legend>
        <div class="msg-to-list">
          ${data.admins
            .map(
              (admin) => `
              <label class="msg-to-item">
                <input type="checkbox" name="to" value="${admin.id}" ${data.admins.length === 1 ? "checked" : ""} />
                <span>${escapeHtml(admin.display_name || "Без позивного")}</span>
              </label>`
            )
            .join("")}
        </div>
      </fieldset>
      <label>Повідомлення
        <textarea id="msgText" rows="5" maxlength="${MAX_LENGTH}" placeholder="Текст повідомлення" data-autofocus></textarea>
        <small id="msgCount" class="msg-count">0 / ${MAX_LENGTH}</small>
      </label>
      <div class="msg-form-foot">
        <p id="msgFormMessage" class="message" role="status"></p>
        <button id="msgSend" class="primary-button" type="submit">Надіслати</button>
      </div>
    </form>`;
}

function renderInbox() {
  const rows = data.rows.filter((row) => row.box === "in");
  if (!rows.length) return '<p class="empty-state">Вхідних повідомлень ще немає.</p>';
  return rows
    .map(
      (row) => `
        <article class="msg-card${row.acked_at ? "" : " is-new"}">
          <header class="msg-meta"><b>Від: ${escapeHtml(who(row.sender_id))}</b><time>${when(row.created_at)}</time></header>
          ${messageText(row.body)}
          <div class="msg-actions">
            ${
              row.acked_at
                ? `<span class="msg-state is-done">Прийнято ${when(row.acked_at)}</span>`
                : `<button class="primary-button" type="button" data-ack="${row.id}">Прийняв</button>`
            }
          </div>
        </article>`
    )
    .join("");
}

function renderSent() {
  const messages = sentMessages();
  if (!messages.length) return '<p class="empty-state">Надісланих повідомлень ще немає.</p>';
  return messages
    .map(
      (message) => `
        <article class="msg-card">
          <header class="msg-meta"><b>Надіслано</b><time>${when(message.created_at)}</time></header>
          ${messageText(message.body)}
          <ul class="msg-recipients">
            ${message.recipients
              .map(
                (row) => `
                <li>
                  <span>${escapeHtml(who(row.recipient_id))}</span>
                  ${
                    row.acked_at
                      ? `<span class="msg-state is-done">ознайомився ${when(row.acked_at)}</span>`
                      : '<span class="msg-state is-wait">очікує</span>'
                  }
                </li>`
              )
              .join("")}
          </ul>
        </article>`
    )
    .join("");
}

const RENDER = { fresh: renderFresh, compose: renderCompose, inbox: renderInbox, sent: renderSent };

function showTab(name) {
  tab = name === "fresh" && !(pendingIn().length + unseenAcks().length) ? "inbox" : name;
  renderTabs();
  $("msgBody").innerHTML = RENDER[tab]();
  if (tab === "compose") $("msgText")?.focus();
}

/* ---------- Дії ---------- */

async function refresh() {
  await fetchMessages();
  renderBadge();
}

async function onBodyClick(event) {
  const ack = event.target.closest("[data-ack]");
  const seen = event.target.closest("[data-seen]");
  if ((!ack && !seen) || busy) return;
  const button = ack || seen;
  busy = true;
  button.disabled = true;
  const { error } = ack
    ? await db.rpc("ack_message", { message_ids: [ack.dataset.ack] })
    : await db.rpc("mark_message_acks_seen", { message_ids: [seen.dataset.seen] });
  busy = false;
  if (error) {
    button.disabled = false;
    button.insertAdjacentHTML("afterend", `<span class="msg-state is-error">${escapeHtml(error.message)}</span>`);
    return;
  }
  await refresh().catch(() => {});
  // Усі нові оброблені — вікно, відкрите саме, закривається
  if (tab === "fresh" && !(pendingIn().length + unseenAcks().length)) {
    closeLayer();
    return;
  }
  showTab(tab);
}

async function onSend(event) {
  event.preventDefault();
  const form = event.target;
  const to = [...form.querySelectorAll('input[name="to"]:checked')].map((input) => input.value);
  const text = $("msgText").value.trim();
  const message = $("msgFormMessage");
  if (!to.length) return setMessage(message, "Оберіть, кому надіслати.", true);
  if (!text) return setMessage(message, "Напишіть повідомлення.", true);

  $("msgSend").disabled = true;
  const { error } = await db.rpc("send_message", { message_body: text, recipient_ids: to });
  $("msgSend").disabled = false;
  if (error) return setMessage(message, `Не надіслано: ${error.message}`, true);

  await refresh().catch(() => {});
  showTab("sent");
}

async function openMessages(start) {
  openLayerEl($("msgLayer"));
  $("msgBody").innerHTML = '<p class="empty-state">Завантаження…</p>';
  $("msgTabs").innerHTML = "";
  try {
    await Promise.all([fetchMessages(), data.admins.length ? null : fetchAdmins()]);
  } catch (error) {
    $("msgBody").innerHTML = `<p class="empty-state">Не вдалося завантажити: ${escapeHtml(error.message)}</p>`;
    return;
  }
  renderBadge();
  showTab(start || (pendingIn().length + unseenAcks().length ? "fresh" : "compose"));
}

/* ---------- Старт ---------- */

// Лише для адмінів. Є нові вхідні або підтвердження — вікно відкривається саме
export async function initMessages() {
  if (!can("admin") || !db) return;
  mountButton();
  try {
    await refresh();
  } catch {
    $("msgButton").hidden = true; // база ще без функцій повідомлень
    return;
  }
  if (pendingIn().length || unseenAcks().length) {
    if (!document.body.classList.contains("has-layer")) openMessages("fresh");
  }
  // Повернулись на вкладку — перевірити нові
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && $("msgLayer").hidden) refresh().catch(() => {});
  });
}
