const elements = {
  token: document.querySelector("#token"),
  account: document.querySelector("#account"),
  fromDate: document.querySelector("#from-date"),
  toDate: document.querySelector("#to-date"),
  delay: document.querySelector("#delay"),
  refresh: document.querySelector("#refresh"),
  status: document.querySelector("#status"),
  opening: document.querySelector("#opening"),
  income: document.querySelector("#income"),
  expense: document.querySelector("#expense"),
  closing: document.querySelector("#closing"),
  periodLabel: document.querySelector("#period-label"),
  greeting: document.querySelector("#greeting"),
  netBadge: document.querySelector("#net-badge"),
  tooltip: document.querySelector("#chart-tooltip"),
  chart: document.querySelector("#chart"),
  points: document.querySelector("#points"),
  duplicateTest: document.querySelector("#duplicate-test"),
  mutationResult: document.querySelector("#mutation-result"),
};

const ACCOUNTS_QUERY = `
  query Accounts {
    viewer { name companyId permissions }
    accounts { id name currency }
  }
`;

const SERIES_QUERY = `
  query Series(
    $accountId: ID!
    $fromDate: Date!
    $toDate: Date!
    $delayMs: Int!
  ) {
    accountFinancialSeries(
      accountId: $accountId
      fromDate: $fromDate
      toDate: $toDate
      delayMs: $delayMs
    ) {
      accountId
      accountName
      currency
      fromDate
      toDate
      openingBalance
      closingBalance
      points {
        date
        totalIncome
        totalExpense
        net
        balance
      }
    }
  }
`;

const CREATE_TRANSACTION = `
  mutation CreateTransaction($input: CreateTransactionInput!) {
    createTransaction(input: $input) {
      id
      accountId
      transactionDate
      transactionType
      amount
      idempotencyKey
    }
  }
`;

// Solo la carga más reciente puede pintar el dashboard. La secuencia descarta
// respuestas viejas y AbortController cancela la petición en el navegador.
let latestRequest = 0;
let activeController = null;

// La sesión solo puede ser una de las opciones fijas del HTML.
function currentToken() {
  return elements.token.querySelector("input:checked").value;
}

function beginRequest() {
  activeController?.abort();
  activeController = new AbortController();
  latestRequest += 1;
  return { id: latestRequest, signal: activeController.signal };
}

async function graphql(query, variables = {}, { signal, token = currentToken() } = {}) {
  const response = await fetch("/graphql", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ query, variables }),
    signal,
  });
  const payload = await response.json();
  if (!response.ok || payload.errors) {
    throw new Error(payload.errors?.[0]?.message ?? `HTTP ${response.status}`);
  }
  return payload.data;
}

function setStatus(message, isError = false) {
  elements.status.textContent = message;
  elements.status.classList.toggle("error", isError);
}

function formatMoney(value) {
  return new Intl.NumberFormat("es-MX", {
    style: "currency",
    currency: "MXN",
  }).format(Number(value));
}

async function loadAccounts() {
  // Cambiar de sesión invalida lo pendiente y borra lo de la sesión anterior.
  const request = beginRequest();
  setStatus("Cargando cuentas…");
  elements.account.innerHTML = "";
  elements.mutationResult.textContent = "Todavía no se ha ejecutado.";
  elements.greeting.textContent = "Hola";
  clearDashboard();
  try {
    const data = await graphql(ACCOUNTS_QUERY, {}, request);
    if (request.id !== latestRequest) return;
    elements.greeting.textContent = `Hola, ${data.viewer.name.split(" ")[0]}`;
    for (const account of data.accounts) {
      const option = document.createElement("option");
      option.value = account.id;
      option.textContent = account.name;
      elements.account.append(option);
    }
    if (data.accounts.length === 0) {
      setStatus("La sesión no tiene cuentas disponibles.");
      return;
    }
    await loadSeries();
  } catch (error) {
    if (request.id !== latestRequest) return;
    setStatus(error.message, true);
    clearDashboard();
  }
}

async function loadSeries() {
  if (!elements.account.value) return;
  const requestedAccount = elements.account.value;
  const requestedFrom = elements.fromDate.value;
  const requestedTo = elements.toDate.value;
  const delayMs = Number(elements.delay.value);

  const request = beginRequest();
  setStatus(`Consultando ${requestedFrom} a ${requestedTo}…`);
  try {
    const data = await graphql(SERIES_QUERY, {
      accountId: requestedAccount,
      fromDate: requestedFrom,
      toDate: requestedTo,
      delayMs,
    }, request);
    if (request.id !== latestRequest) return;

    renderSeries(data.accountFinancialSeries);
    setStatus(`Actualizado: ${data.accountFinancialSeries.accountName}.`);
  } catch (error) {
    // Incluye el AbortError de una petición cancelada: ya no es la vigente.
    if (request.id !== latestRequest) return;
    setStatus(error.message, true);
    clearDashboard();
  }
}

function clearDashboard() {
  for (const element of [
    elements.opening,
    elements.income,
    elements.expense,
    elements.closing,
  ]) {
    element.textContent = "$0.00";
    element.classList.remove("negative");
  }
  elements.netBadge.textContent = "Neto $0.00";
  elements.netBadge.classList.remove("negative");
  elements.periodLabel.textContent = "";
  elements.points.innerHTML = "";
  chartPoints = [];
  elements.chart.innerHTML = "";
  elements.tooltip.hidden = true;
}

function negativeClass(value) {
  return Number(value) < 0 ? "negative" : "";
}

function renderSeries(series) {
  // Suma en centavos enteros para no acumular error de punto flotante.
  const sumCents = (field) =>
    series.points.reduce(
      (total, point) => total + Math.round(Number(point[field]) * 100),
      0,
    );
  const totalIncome = sumCents("totalIncome") / 100;
  const totalExpense = sumCents("totalExpense") / 100;
  const net = sumCents("net") / 100;

  elements.opening.textContent = formatMoney(series.openingBalance);
  elements.opening.classList.toggle("negative", Number(series.openingBalance) < 0);
  elements.income.textContent = formatMoney(totalIncome);
  elements.expense.textContent = formatMoney(totalExpense);
  elements.closing.textContent = formatMoney(series.closingBalance);
  elements.closing.classList.toggle("negative", Number(series.closingBalance) < 0);
  elements.netBadge.textContent = `Neto ${net > 0 ? "+" : ""}${formatMoney(net)}`;
  elements.netBadge.classList.toggle("negative", net < 0);
  elements.periodLabel.textContent = `${series.fromDate} — ${series.toDate}`;

  elements.points.innerHTML = series.points
    .map(
      (point) => `
        <tr>
          <td>${point.date}</td>
          <td>${formatMoney(point.totalIncome)}</td>
          <td>${formatMoney(point.totalExpense)}</td>
          <td class="${negativeClass(point.net)}">${formatMoney(point.net)}</td>
          <td class="${negativeClass(point.balance)}">${formatMoney(point.balance)}</td>
        </tr>
      `,
    )
    .join("");

  chartPoints = series.points;
  renderChart();
}

let chartPoints = [];

// Barra con las esquinas redondeadas solo en el extremo del dato.
function barPath(x, top, width, bottom) {
  const radius = Math.min(4, width / 2, bottom - top);
  if (bottom - top <= 0) return "";
  return `M${x},${bottom}V${top + radius}Q${x},${top} ${x + radius},${top}
    H${x + width - radius}Q${x + width},${top} ${x + width},${top + radius}V${bottom}Z`;
}

function renderChart() {
  const points = chartPoints;
  elements.tooltip.hidden = true;
  if (points.length === 0) {
    elements.chart.innerHTML = "";
    return;
  }

  const left = 44;
  const right = 8;
  const top = 12;
  const bottom = 30;
  // Un píxel del viewBox es un píxel en pantalla; con muchos días hay scroll
  // dentro de la tarjeta, nunca en la página.
  const available = Math.floor(elements.chart.getBoundingClientRect().width);
  const width = Math.max(available, left + right + points.length * 32);
  const height = 260;
  const plotWidth = width - left - right;
  const plotHeight = height - top - bottom;
  const values = points.flatMap((point) => [
    0,
    Number(point.totalIncome),
    Number(point.totalExpense),
    Number(point.balance),
  ]);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const range = max - min || 1;
  const slot = plotWidth / points.length;
  const x = (index) => left + slot * (index + 0.5);
  const y = (value) => top + ((max - value) / range) * plotHeight;
  const zeroY = y(0);
  const barWidth = Math.max(4, Math.min(16, slot / 3));
  const compact = new Intl.NumberFormat("es-MX", {
    notation: "compact",
    maximumFractionDigits: 1,
  });

  const grid = [0, 0.25, 0.5, 0.75, 1]
    .map((step) => {
      const value = min + range * step;
      return `
        <line class="grid-line" x1="${left}" y1="${y(value)}" x2="${width - right}" y2="${y(value)}" />
        <text class="axis-label" x="${left - 8}" y="${y(value) + 4}" text-anchor="end">${compact.format(value)}</text>
      `;
    })
    .join("");

  const bar = (value, barX, name) => {
    const amount = Number(value);
    return `<path class="bar-${name}" d="${barPath(barX, y(amount), barWidth, zeroY)}" />`;
  };

  const days = points
    .map(
      (point, index) => `
        ${bar(point.totalIncome, x(index) - barWidth - 1, "income")}
        ${bar(point.totalExpense, x(index) + 1, "expense")}
        <text class="axis-label" x="${x(index)}" y="${height - 8}" text-anchor="middle">${point.date.slice(5)}</text>
      `,
    )
    .join("");

  const line = points
    .map((point, index) => `${x(index)},${y(Number(point.balance))}`)
    .join(" ");
  const dots = points
    .map(
      (point, index) =>
        `<circle class="balance-dot" cx="${x(index)}" cy="${y(Number(point.balance))}" r="4" />`,
    )
    .join("");
  // Zona de hover por día, más grande que las marcas (incluye días en cero).
  const targets = points
    .map(
      (point, index) =>
        `<rect class="hit" data-index="${index}" x="${left + slot * index}" y="${top}"
          width="${slot}" height="${plotHeight}" />`,
    )
    .join("");

  elements.chart.innerHTML = `
    <svg width="${width}" height="${height}" role="img"
      aria-label="Ingresos, egresos y saldo acumulado">
      ${grid}
      <line class="zero-line" x1="${left}" y1="${zeroY}" x2="${width - right}" y2="${zeroY}" />
      ${days}
      <polyline class="balance-line" points="${line}" />
      ${dots}
      ${targets}
    </svg>
  `;
}

function showTooltip(event) {
  const index = event.target.dataset?.index;
  if (index === undefined) {
    elements.tooltip.hidden = true;
    return;
  }
  const point = chartPoints[Number(index)];
  elements.tooltip.innerHTML = `
    <strong>${point.date}</strong>
    <span>Ingresos <b>${formatMoney(point.totalIncome)}</b></span>
    <span>Egresos <b>${formatMoney(point.totalExpense)}</b></span>
    <span>Saldo <b>${formatMoney(point.balance)}</b></span>
  `;
  elements.tooltip.hidden = false;
  const box = elements.tooltip.parentElement.getBoundingClientRect();
  const target = event.target.getBoundingClientRect();
  const center = target.left + target.width / 2 - box.left;
  const half = elements.tooltip.offsetWidth / 2;
  elements.tooltip.style.left = `${Math.min(Math.max(center, half), box.width - half)}px`;
}

function showMutationResult(rows) {
  elements.mutationResult.replaceChildren(
    ...rows.map(([label, value]) => {
      const row = document.createElement("div");
      const name = document.createElement("span");
      const content = document.createElement("strong");
      name.textContent = label;
      content.textContent = value;
      row.append(name, content);
      return row;
    }),
  );
}

async function runDuplicateTest() {
  if (!elements.account.value) return;
  const token = currentToken();
  const key = crypto.randomUUID();
  const input = {
    accountId: elements.account.value,
    transactionDate: elements.toDate.value,
    transactionType: "INCOME",
    amount: "10.00",
    idempotencyKey: key,
  };

  elements.duplicateTest.disabled = true;
  elements.mutationResult.textContent = "Enviando…";
  try {
    const first = await graphql(CREATE_TRANSACTION, { input }, { token });
    const second = await graphql(CREATE_TRANSACTION, { input }, { token });
    // Si cambió la sesión, estos identificadores ya no deben mostrarse.
    if (token !== currentToken()) return;
    showMutationResult([
      ["Primer ID", first.createTransaction.id],
      ["Segundo ID", second.createTransaction.id],
      [
        "Mismo identificador",
        first.createTransaction.id === second.createTransaction.id ? "Sí" : "No",
      ],
      ["Llave", key],
    ]);
    await loadSeries();
  } catch (error) {
    if (token !== currentToken()) return;
    showMutationResult([["Error", error.message]]);
  } finally {
    elements.duplicateTest.disabled = false;
  }
}

elements.refresh.addEventListener("click", loadSeries);
elements.account.addEventListener("change", loadSeries);
elements.token.addEventListener("change", loadAccounts);
elements.duplicateTest.addEventListener("click", runDuplicateTest);
elements.chart.addEventListener("pointermove", showTooltip);
elements.chart.addEventListener("pointerdown", showTooltip);
elements.chart.addEventListener("pointerleave", () => {
  elements.tooltip.hidden = true;
});
new ResizeObserver(() => renderChart()).observe(elements.chart);

loadAccounts();
