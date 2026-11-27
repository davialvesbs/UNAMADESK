const STORAGE_KEY = "helpdesk_tickets_v1";
const HOUR = 3600000;

const PRIORITIES = {
  low: { label: "Baixa", hours: 16 },
  medium: { label: "Média", hours: 8 },
  high: { label: "Alta", hours: 4 }
};
const STATUSES = {
  open: "Aberto",
  progress: "Em andamento",
  waiting: "Aguardando",
  resolved: "Resolvido"
};

const $ = (s) => document.querySelector(s);
const screens = ["access-screen", "employee-screen", "technician-screen"];
const num = (id) => String(id).padStart(3, "0");
const countText = (n) => `${n} ${n === 1 ? "chamado" : "chamados"}`;
const findTicket = (id) => tickets.find((t) => t.id === Number(id));

let tickets = loadTickets();
let activeProfile = null;
let currentRequester = "";

/* ---------- Armazenamento ---------- */
function loadTickets() {
  try {
    const data = JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]");
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}
const saveTickets = () => localStorage.setItem(STORAGE_KEY, JSON.stringify(tickets));

/* ---------- Utilidades ---------- */
function escapeHTML(v = "") {
  return String(v).replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

const formatDate = (ts) =>
  new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short" }).format(new Date(ts));

function formatDuration(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  return [s / 3600, (s % 3600) / 60, s % 60]
    .map((n) => String(Math.floor(n)).padStart(2, "0"))
    .join(":");
}

function toast(message) {
  const node = document.createElement("div");
  node.className = "toast";
  node.textContent = message;
  $("#toast-region").append(node);
  setTimeout(() => node.remove(), 3000);
}

function addHistory(ticket, text) {
  (ticket.history ||= []).unshift({ text, at: Date.now() });
}

/* ---------- SLA: só conta seg–sex, das 08h às 18h ---------- */
const isBusinessDay = (d) => d.getDay() >= 1 && d.getDay() <= 5;
const atHour = (d, h) => new Date(d).setHours(h, 0, 0, 0);

function businessMsBetween(start, end) {
  let total = 0;
  const day = new Date(start);
  day.setHours(0, 0, 0, 0);

  for (; day < end; day.setDate(day.getDate() + 1)) {
    if (!isBusinessDay(day)) continue;
    total += Math.max(0, Math.min(atHour(day, 18), end) - Math.max(atHour(day, 8), start));
  }
  return total;
}

function addBusinessHours(start, hours) {
  let left = hours * HOUR;
  const day = new Date(start);
  day.setHours(0, 0, 0, 0);

  for (; ; day.setDate(day.getDate() + 1)) {
    if (!isBusinessDay(day)) continue;
    const from = Math.max(atHour(day, 8), start);
    const available = atHour(day, 18) - from;
    if (available <= 0) continue;
    if (left <= available) return from + left;
    left -= available;
  }
}

function getSla(ticket, now = Date.now()) {
  const allowed = PRIORITIES[ticket.priority].hours * HOUR;
  const deadline = addBusinessHours(ticket.createdAt, PRIORITIES[ticket.priority].hours);
  const end = ticket.status === "resolved" ? ticket.resolvedAt || now : now;
  const remaining = allowed - businessMsBetween(ticket.createdAt, end);

  const state =
    ticket.status === "resolved" ? "resolved" :
    remaining <= 0 ? "late" :
    remaining <= allowed * 0.25 ? "risk" : "safe";

  return { remaining, allowed, deadline, state };
}

/* ---------- Componentes ---------- */
const tag = (cls, label) => `<span class="tag tag-${cls}">${label}</span>`;

function slaMarkup(ticket) {
  const sla = getSla(ticket);
  const resolved = ticket.status === "resolved";
  const cls = sla.state === "risk" || sla.state === "late" ? sla.state : "";
  const time = sla.remaining < 0 ? `-${formatDuration(-sla.remaining)}` : formatDuration(sla.remaining);
  const percent = Math.max(0, Math.min(100, (sla.remaining / sla.allowed) * 100));
  const label = resolved ? "Chamado resolvido" : sla.state === "late" ? "SLA ultrapassado" : "Tempo útil restante";

  return `
    <div class="sla-box ${cls}" data-sla="${ticket.id}">
      <div class="sla-label">${label}</div>
      <div class="sla-time">${resolved ? "Concluído" : time}</div>
      <div class="sla-progress"><span style="width:${percent}%"></span></div>
    </div>`;
}

function ticketCard(t, technician = false) {
  const actions = technician
    ? `<select class="status-change" data-id="${t.id}" aria-label="Alterar status">
         ${Object.entries(STATUSES).map(([k, v]) =>
           `<option value="${k}" ${t.status === k ? "selected" : ""}>${v}</option>`).join("")}
       </select>
       <button class="mini-button" data-action="details" data-id="${t.id}">Detalhes</button>
       <button class="mini-button danger" data-action="delete" data-id="${t.id}">Excluir</button>`
    : `<button class="mini-button" data-action="details" data-id="${t.id}">Ver detalhes</button>`;

  return `
    <article class="ticket-card priority-${t.priority}">
      <div class="ticket-top">
        ${tag(t.priority, PRIORITIES[t.priority].label)}
        <span class="ticket-number">#${num(t.id)}</span>
      </div>
      <h3>${escapeHTML(t.title)}</h3>
      <p class="ticket-description">${escapeHTML(t.description)}</p>
      <div class="ticket-meta">
        <span>Solicitante: <strong>${escapeHTML(t.requester)}</strong></span>
        <span>${escapeHTML(t.category)}</span>
      </div>
      <div class="ticket-meta" style="margin-top:7px">
        ${tag(t.status, STATUSES[t.status])}
        <span>Aberto em ${formatDate(t.createdAt)}</span>
      </div>
      ${slaMarkup(t)}
      <div class="ticket-actions">${actions}</div>
    </article>`;
}

/* ---------- Renderização ---------- */
const matches = (t, q) =>
  `${t.title} ${t.description} ${t.requester} ${t.id}`.toLowerCase().includes(q);

function renderEmployee() {
  const q = $("#employee-search").value.toLowerCase();
  const status = $("#employee-filter").value;

  const list = tickets.filter(
    (t) =>
      t.requester.toLowerCase() === currentRequester.toLowerCase() &&
      (status === "all" || t.status === status) &&
      matches(t, q)
  );

  $("#employee-count").textContent = countText(list.length);
  $("#employee-tickets").innerHTML = list.length
    ? list.map((t) => ticketCard(t)).join("")
    : `<div class="empty-state">Nenhum chamado encontrado. Quando você abrir uma solicitação, ela aparecerá aqui.</div>`;
}

function updateStats() {
  const active = tickets.filter((t) => t.status !== "resolved");
  const count = (state) => active.filter((t) => getSla(t).state === state).length;

  $("#stat-open").textContent = active.length;
  $("#stat-safe").textContent = count("safe");
  $("#stat-risk").textContent = count("risk");
  $("#stat-late").textContent = count("late");
}

function renderTechnician() {
  updateStats();
  const q = $("#tech-search").value.toLowerCase();
  const status = $("#tech-status-filter").value;
  const priority = $("#tech-priority-filter").value;
  const sort = $("#tech-sort").value;

  const list = tickets
    .filter((t) =>
      (status === "all" || t.status === status) &&
      (priority === "all" || t.priority === priority) &&
      matches(t, q))
    .sort((a, b) =>
      sort === "newest" ? b.createdAt - a.createdAt :
      sort === "deadline" ? getSla(a).remaining - getSla(b).remaining :
      a.createdAt - b.createdAt);

  $("#tech-count").textContent = countText(list.length);
  $("#technician-tickets").innerHTML = list.length
    ? list.map((t) => ticketCard(t, true)).join("")
    : `<div class="empty-state">Nenhum chamado corresponde aos filtros selecionados.</div>`;
}

function updateClock() {
  const now = new Date();
  $("#business-clock").textContent = new Intl.DateTimeFormat("pt-BR", {
    weekday: "short", day: "2-digit", month: "short",
    hour: "2-digit", minute: "2-digit", second: "2-digit"
  }).format(now);

  const working = isBusinessDay(now) && now.getHours() >= 8 && now.getHours() < 18;
  $("#sla-status").innerHTML = `
    <i style="background:${working ? "#32d69a" : "#e8ad42"}"></i>
    ${working ? "SLA contando (expediente até 18h)" : "Fora do expediente — SLA pausado"}`;
}

function renderAll() {
  if (activeProfile === "employee") renderEmployee();
  if (activeProfile === "technician") renderTechnician();
  updateClock();
}

// Atualiza só os contadores de SLA (recriar a lista fecharia o seletor de status no celular)
function tickSla() {
  document.querySelectorAll("[data-sla]").forEach((box) => {
    const t = findTicket(box.dataset.sla);
    if (t) box.outerHTML = slaMarkup(t).trim();
  });
  if (activeProfile === "technician") updateStats();
}

function showScreen(id) {
  screens.forEach((s) => $("#" + s).classList.toggle("hidden", s !== id));
  activeProfile = id === "employee-screen" ? "employee" : id === "technician-screen" ? "technician" : null;
  renderAll();

  if (id === "employee-screen" && !$("#requester").value) $("#requester").value = currentRequester;
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function showDetails(t) {
  $("#dialog-title").textContent = `Chamado #${num(t.id)}`;

  const rows = [
    ["Título", escapeHTML(t.title)],
    ["Solicitante", escapeHTML(t.requester)],
    ["Categoria e prioridade", `${escapeHTML(t.category)} • ${PRIORITIES[t.priority].label}`],
    ["Status", STATUSES[t.status]],
    ["Descrição", escapeHTML(t.description)],
    ["Aberto em", formatDate(t.createdAt)]
  ].map(([k, v]) => `<div class="detail-row"><strong>${k}</strong>${v}</div>`).join("");

  const history = (t.history || [])
    .map((h) => `<div class="history-item">${escapeHTML(h.text)}<time>${formatDate(h.at)}</time></div>`)
    .join("");

  $("#dialog-content").innerHTML = `
    ${rows}
    ${slaMarkup(t)}
    <div class="detail-history">
      <h3>Histórico</h3>
      ${history || '<p class="form-footnote">Sem movimentações registradas.</p>'}
    </div>`;

  $("#details-dialog").showModal();
}

/* ---------- Eventos ---------- */
$("#ticket-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const form = new FormData(e.currentTarget);
  const [requester, title, description] = ["requester", "title", "description"]
    .map((k) => String(form.get(k)).trim());

  if (!requester || !title || !description) return toast("Preencha todos os campos obrigatórios.");

  const id = tickets.reduce((max, t) => Math.max(max, t.id), 0) + 1;
  const ticket = {
    id, requester, title, description,
    category: form.get("category"),
    priority: form.get("priority"),
    status: "open",
    createdAt: Date.now(),
    resolvedAt: null,
    history: []
  };
  addHistory(ticket, "Chamado aberto pelo funcionário.");

  tickets.unshift(ticket);
  saveTickets();
  currentRequester = requester;

  e.currentTarget.reset();
  $("#priority").value = "medium";
  renderAll();
  toast(`Chamado #${num(id)} aberto com sucesso!`);
});

document.addEventListener("click", (e) => {
  const enter = e.target.closest("[data-enter]");
  if (enter) {
    if (enter.dataset.enter === "technician") return showScreen("technician-screen");

    const name = prompt("Informe seu nome para consultar seus chamados:");
    if (!name?.trim()) return;
    currentRequester = name.trim();
    return showScreen("employee-screen");
  }

  if (e.target.closest("[data-home]")) return showScreen("access-screen");

  const action = e.target.closest("[data-action]");
  const ticket = action && findTicket(action.dataset.id);
  if (!ticket) return;

  if (action.dataset.action === "details") return showDetails(ticket);

  if (action.dataset.action === "delete" &&
      confirm(`Excluir o chamado #${ticket.id}? Esta ação não pode ser desfeita.`)) {
    tickets = tickets.filter((t) => t.id !== ticket.id);
    saveTickets();
    renderAll();
    toast("Chamado excluído.");
  }
});

document.addEventListener("change", (e) => {
  if (!e.target.matches(".status-change")) return;

  const ticket = findTicket(e.target.dataset.id);
  const status = e.target.value;
  if (!ticket || ticket.status === status) return;

  ticket.status = status;
  ticket.resolvedAt = status === "resolved" ? Date.now() : null;
  addHistory(ticket, `Status alterado para "${STATUSES[status]}".`);

  saveTickets();
  renderAll();
  toast("Status do chamado atualizado.");
});

$("#close-dialog").addEventListener("click", () => $("#details-dialog").close());
$("#details-dialog").addEventListener("click", (e) => {
  if (e.target === e.currentTarget) e.currentTarget.close();
});

["employee-search", "employee-filter", "tech-search", "tech-status-filter", "tech-priority-filter", "tech-sort"]
  .forEach((id) => ["input", "change"].forEach((ev) => $("#" + id).addEventListener(ev, renderAll)));

setInterval(() => { updateClock(); tickSla(); }, 1000);
updateClock();