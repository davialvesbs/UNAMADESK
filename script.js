const STORAGE_KEY = "helpdesk_tickets_v1";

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

const $ = (selector) => document.querySelector(selector);

const screens = ["access-screen", "employee-screen", "technician-screen"];

let tickets = loadTickets();
let activeProfile = null;

function loadTickets() {
  try {
    const data = JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]");
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}

function saveTickets() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(tickets));
}

function showScreen(screenId) {
  screens.forEach(id => {
    $("#" + id).classList.toggle("hidden", id !== screenId);
  });

  activeProfile =
    screenId === "employee-screen" ? "employee" :
    screenId === "technician-screen" ? "technician" :
    null;

  renderAll();

  // Já deixa o nome informado no campo do formulário
  if (screenId === "employee-screen" && !$("#requester").value) {
    $("#requester").value = window.currentRequester || "";
  }

  window.scrollTo({ top: 0, behavior: "smooth" });
}

function toast(message) {
  const node = document.createElement("div");

  node.className = "toast";
  node.textContent = message;

  $("#toast-region").append(node);

  setTimeout(() => node.remove(), 3000);
}

function formatDate(timestamp) {
  return new Intl.DateTimeFormat("pt-BR", {
    dateStyle: "short",
    timeStyle: "short"
  }).format(new Date(timestamp));
}

function isBusinessDay(date) {
  const day = date.getDay();
  return day >= 1 && day <= 5;
}

function nextBusinessStart(date) {
  const next = new Date(date);

  next.setHours(8, 0, 0, 0);

  if (date.getHours() >= 18 || !isBusinessDay(date)) {
    do {
      next.setDate(next.getDate() + 1);
    } while (!isBusinessDay(next));

    next.setHours(8, 0, 0, 0);
  }

  return next;
}

// Soma somente o tempo útil: segunda a sexta, das 08h às 18h.
function addBusinessHours(startTimestamp, hours) {
  let cursor = new Date(startTimestamp);
  let remaining = hours * 60 * 60 * 1000;

  while (remaining > 0) {
    if (!isBusinessDay(cursor) || cursor.getHours() >= 18) {
      cursor = nextBusinessStart(cursor);
      continue;
    }

    if (cursor.getHours() < 8) {
      cursor.setHours(8, 0, 0, 0);
    }

    const closing = new Date(cursor);
    closing.setHours(18, 0, 0, 0);

    const available = closing.getTime() - cursor.getTime();
    const consumed = Math.min(remaining, available);

    cursor = new Date(cursor.getTime() + consumed);
    remaining -= consumed;

    if (remaining > 0) {
      cursor = nextBusinessStart(cursor);
    }
  }

  return cursor.getTime();
}

function businessMsBetween(startTimestamp, endTimestamp) {
  if (endTimestamp <= startTimestamp) return 0;

  let cursor = new Date(startTimestamp);
  let total = 0;

  while (cursor.getTime() < endTimestamp) {
    if (!isBusinessDay(cursor) || cursor.getHours() >= 18) {
      cursor = nextBusinessStart(cursor);

      if (cursor.getTime() >= endTimestamp) break;
    }

    if (cursor.getHours() < 8) {
      cursor.setHours(8, 0, 0, 0);
    }

    const closing = new Date(cursor);
    closing.setHours(18, 0, 0, 0);

    const segmentEnd = Math.min(
      closing.getTime(),
      endTimestamp
    );

    if (segmentEnd > cursor.getTime()) {
      total += segmentEnd - cursor.getTime();
    }

    cursor = new Date(segmentEnd);

    if (cursor.getTime() < endTimestamp && cursor.getHours() >= 18) {
      cursor = nextBusinessStart(cursor);
    }
  }

  return total;
}

function getSla(ticket, now = Date.now()) {
  const allowed = PRIORITIES[ticket.priority].hours * 3600000;

  const deadline = addBusinessHours(
    ticket.createdAt,
    PRIORITIES[ticket.priority].hours
  );

  if (ticket.status === "resolved") {
    return {
      remaining: Math.max(
        0,
        ticket.resolvedAt
          ? businessMsBetween(ticket.createdAt, ticket.resolvedAt)
          : allowed
      ),
      allowed,
      deadline,
      state: "resolved"
    };
  }

  const elapsed = businessMsBetween(ticket.createdAt, now);
  const remaining = allowed - elapsed;

  const state =
    remaining <= 0 ? "late" :
    remaining <= allowed * .25 ? "risk" :
    "safe";

  return { remaining, allowed, deadline, state };
}

function formatDuration(ms) {
  if (ms <= 0) return "00:00:00";

  const seconds = Math.floor(ms / 1000);
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;

  return [h, m, s]
    .map(n => String(n).padStart(2, "0"))
    .join(":");
}

function priorityTag(priority) {
  return `<span class="tag tag-${priority}">
    ${PRIORITIES[priority].label}
  </span>`;
}

function statusTag(status) {
  return `<span class="tag tag-${status}">
    ${STATUSES[status]}
  </span>`;
}

function slaMarkup(ticket) {
  const sla = getSla(ticket);

  const stateClass =
    sla.state === "risk" ? "risk" :
    sla.state === "late" ? "late" : "";

  const remaining = sla.remaining < 0
    ? `-${formatDuration(Math.abs(sla.remaining))}`
    : formatDuration(sla.remaining);

  const percent = Math.max(
    0,
    Math.min(100, (sla.remaining / sla.allowed) * 100)
  );

  const label =
    ticket.status === "resolved" ? "Chamado resolvido" :
    sla.state === "late" ? "SLA ultrapassado" :
    "Tempo útil restante";

  return `
    <div class="sla-box ${stateClass}" data-sla="${ticket.id}">
      <div class="sla-label">${label}</div>
      <div class="sla-time">
        ${ticket.status === "resolved" ? "Concluído" : remaining}
      </div>
      <div class="sla-progress">
        <span style="width:${percent}%"></span>
      </div>
    </div>
  `;
}

function ticketCard(ticket, technician = false) {
  const actions = technician
    ? `
      <div class="ticket-actions">
        <select class="status-change" data-id="${ticket.id}" aria-label="Alterar status">
          ${Object.entries(STATUSES).map(([key, value]) => `
            <option value="${key}" ${ticket.status === key ? "selected" : ""}>
              ${value}
            </option>
          `).join("")}
        </select>

        <button class="mini-button" data-action="details" data-id="${ticket.id}">
          Detalhes
        </button>

        <button class="mini-button danger" data-action="delete" data-id="${ticket.id}">
          Excluir
        </button>
      </div>
    `
    : `
      <div class="ticket-actions">
        <button class="mini-button" data-action="details" data-id="${ticket.id}">
          Ver detalhes
        </button>
      </div>
    `;

  return `
    <article class="ticket-card priority-${ticket.priority}">
      <div class="ticket-top">
        ${priorityTag(ticket.priority)}
        <span class="ticket-number">#${String(ticket.id).padStart(3, "0")}</span>
      </div>

      <h3>${escapeHTML(ticket.title)}</h3>

      <p class="ticket-description">
        ${escapeHTML(ticket.description)}
      </p>

      <div class="ticket-meta">
        <span>Solicitante: <strong>${escapeHTML(ticket.requester)}</strong></span>
        <span>${escapeHTML(ticket.category)}</span>
      </div>

      <div class="ticket-meta" style="margin-top:7px">
        ${statusTag(ticket.status)}
        <span>Aberto em ${formatDate(ticket.createdAt)}</span>
      </div>

      ${slaMarkup(ticket)}
      ${actions}
    </article>
  `;
}

function escapeHTML(value = "") {
  return String(value).replace(/[&<>"']/g, char => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  }[char]));
}

function renderEmployee() {
  const query = ($("#employee-search").value || "").toLowerCase();
  const filter = $("#employee-filter").value;

  const list = tickets
    .filter(t =>
      t.requester.toLowerCase() ===
      (window.currentRequester || "").toLowerCase()
    )
    .filter(t => filter === "all" || t.status === filter)
    .filter(t =>
      `${t.title} ${t.description} ${t.id}`
        .toLowerCase()
        .includes(query)
    );

  $("#employee-count").textContent =
    `${list.length} ${list.length === 1 ? "chamado" : "chamados"}`;

  $("#employee-tickets").innerHTML = list.length
    ? list.map(t => ticketCard(t)).join("")
    : `
      <div class="empty-state">
        Nenhum chamado encontrado. Quando você abrir uma solicitação,
        ela aparecerá aqui.
      </div>
    `;
}

function updateStats() {
  const now = Date.now();
  const active = tickets.filter(t => t.status !== "resolved");
  const count = state => active.filter(t => getSla(t, now).state === state).length;

  $("#stat-open").textContent = active.length;
  $("#stat-safe").textContent = count("safe");
  $("#stat-risk").textContent = count("risk");
  $("#stat-late").textContent = count("late");
}

// Atualiza só os contadores de SLA a cada segundo.
// Recriar a lista inteira fechava o seletor de status e tirava o foco no celular.
function tickSla() {
  document.querySelectorAll("[data-sla]").forEach(box => {
    const ticket = tickets.find(t => t.id === Number(box.dataset.sla));
    if (ticket) box.outerHTML = slaMarkup(ticket).trim();
  });

  if (activeProfile === "technician") updateStats();
}

function renderTechnician() {
  updateStats();

  const query = ($("#tech-search").value || "").toLowerCase();
  const status = $("#tech-status-filter").value;
  const priority = $("#tech-priority-filter").value;
  const sort = $("#tech-sort").value;

  let list = tickets
    .filter(t => status === "all" || t.status === status)
    .filter(t => priority === "all" || t.priority === priority)
    .filter(t =>
      `${t.title} ${t.requester} ${t.id} ${t.description}`
        .toLowerCase()
        .includes(query)
    );

  list.sort((a, b) =>
    sort === "newest"
      ? b.createdAt - a.createdAt
      : sort === "deadline"
        ? getSla(a).remaining - getSla(b).remaining
        : a.createdAt - b.createdAt
  );

  $("#tech-count").textContent =
    `${list.length} ${list.length === 1 ? "chamado" : "chamados"}`;

  $("#technician-tickets").innerHTML = list.length
    ? list.map(t => ticketCard(t, true)).join("")
    : `
      <div class="empty-state">
        Nenhum chamado corresponde aos filtros selecionados.
      </div>
    `;
}

function renderAll() {
  if (activeProfile === "employee") renderEmployee();
  if (activeProfile === "technician") renderTechnician();

  updateClock();
}

function updateClock() {
  const now = new Date();

  $("#business-clock").textContent =
    new Intl.DateTimeFormat("pt-BR", {
      weekday: "short",
      day: "2-digit",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit"
    }).format(now);

  const working =
    isBusinessDay(now) &&
    now.getHours() >= 8 &&
    now.getHours() < 18;

  $("#sla-status").innerHTML = `
    <i style="background:${working ? "#32d69a" : "#e8ad42"}"></i>
    ${working
      ? "SLA contando (expediente até 18h)"
      : "Fora do expediente — SLA pausado"}
  `;
}

function addHistory(ticket, text) {
  ticket.history = ticket.history || [];

  ticket.history.unshift({
    text,
    at: Date.now()
  });
}

$("#ticket-form").addEventListener("submit", event => {
  event.preventDefault();

  const form = new FormData(event.currentTarget);

  const requester = String(form.get("requester")).trim();
  const title = String(form.get("title")).trim();
  const description = String(form.get("description")).trim();

  if (!requester || !title || !description) {
    return toast("Preencha todos os campos obrigatórios.");
  }

  const id = tickets.reduce(
    (max, t) => Math.max(max, t.id),
    0
  ) + 1;

  const ticket = {
    id,
    requester,
    title,
    description,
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

  window.currentRequester = requester;

  event.currentTarget.reset();
  $("#priority").value = "medium";

  renderAll();

  toast(`Chamado #${String(id).padStart(3, "0")} aberto com sucesso!`);
});

document.addEventListener("click", event => {
  const enter = event.target.closest("[data-enter]");

  if (enter) {
    if (enter.dataset.enter === "employee") {
      const name = prompt("Informe seu nome para consultar seus chamados:");

      if (!name || !name.trim()) return;

      window.currentRequester = name.trim();

      showScreen("employee-screen");
    } else {
      showScreen("technician-screen");
    }

    return;
  }

  if (event.target.closest("[data-home]")) {
    showScreen("access-screen");
    return;
  }

  const action = event.target.closest("[data-action]");

  if (!action) return;

  const ticket = tickets.find(
    t => t.id === Number(action.dataset.id)
  );

  if (!ticket) return;

  if (action.dataset.action === "delete") {
    if (!confirm(`Excluir o chamado #${ticket.id}? Esta ação não pode ser desfeita.`)) {
      return;
    }

    tickets = tickets.filter(t => t.id !== ticket.id);

    saveTickets();
    renderAll();

    toast("Chamado excluído.");
  }

  if (action.dataset.action === "details") {
    showDetails(ticket);
  }
});

document.addEventListener("change", event => {
  if (event.target.matches(".status-change")) {
    const ticket = tickets.find(
      t => t.id === Number(event.target.dataset.id)
    );

    if (!ticket) return;

    const newStatus = event.target.value;

    if (ticket.status === newStatus) return;

    ticket.status = newStatus;

    if (newStatus === "resolved") {
      ticket.resolvedAt = Date.now();
    } else {
      ticket.resolvedAt = null;
    }

    addHistory(ticket, `Status alterado para "${STATUSES[newStatus]}".`);

    saveTickets();
    renderAll();

    toast("Status do chamado atualizado.");
  }
});

function showDetails(ticket) {
  $("#dialog-title").textContent =
    `Chamado #${String(ticket.id).padStart(3, "0")}`;

  const history = (ticket.history || [])
    .map(item => `
      <div class="history-item">
        ${escapeHTML(item.text)}
        <time>${formatDate(item.at)}</time>
      </div>
    `)
    .join("");

  $("#dialog-content").innerHTML = `
    <div class="detail-row">
      <strong>Título</strong>
      ${escapeHTML(ticket.title)}
    </div>

    <div class="detail-row">
      <strong>Solicitante</strong>
      ${escapeHTML(ticket.requester)}
    </div>

    <div class="detail-row">
      <strong>Categoria e prioridade</strong>
      ${escapeHTML(ticket.category)} • ${PRIORITIES[ticket.priority].label}
    </div>

    <div class="detail-row">
      <strong>Status</strong>
      ${STATUSES[ticket.status]}
    </div>

    <div class="detail-row">
      <strong>Descrição</strong>
      ${escapeHTML(ticket.description)}
    </div>

    <div class="detail-row">
      <strong>Aberto em</strong>
      ${formatDate(ticket.createdAt)}
    </div>

    ${slaMarkup(ticket)}

    <div class="detail-history">
      <h3>Histórico</h3>
      ${history || '<p class="form-footnote">Sem movimentações registradas.</p>'}
    </div>
  `;

  $("#details-dialog").showModal();
}

$("#close-dialog").addEventListener("click", () => {
  $("#details-dialog").close();
});

$("#details-dialog").addEventListener("click", event => {
  if (event.target === $("#details-dialog")) {
    $("#details-dialog").close();
  }
});

[
  "employee-search",
  "employee-filter",
  "tech-search",
  "tech-status-filter",
  "tech-priority-filter",
  "tech-sort"
].forEach(id => {
  $("#" + id).addEventListener("input", renderAll);
  $("#" + id).addEventListener("change", renderAll);
});

setInterval(() => {
  updateClock();
  tickSla();
}, 1000);

updateClock();