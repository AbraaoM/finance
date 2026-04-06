const STORAGE_KEY = "finance.transactions.v1";
const META_KEY = "finance.meta.v1";
const CATEGORY_OVERRIDES_KEY = "finance.categoryOverrides.v1";

const CATEGORY_OPTIONS = [
  "Alimentação",
  "Transporte",
  "Entretenimento",
  "Telefone/Internet",
  "Compras",
  "Encargos financeiros",
  "Ajuste de fatura",
  "Outros",
];

const elements = {
  csvFile: document.getElementById("csvFile"),
  loadSampleBtn: document.getElementById("loadSampleBtn"),
  clearStorageBtn: document.getElementById("clearStorageBtn"),
  statusText: document.getElementById("statusText"),
  metrics: document.getElementById("metrics"),
  insightsList: document.getElementById("insightsList"),
  transactionsBody: document.getElementById("transactionsBody"),
  categoryBars: document.getElementById("categoryBars"),
  searchInput: document.getElementById("searchInput"),
};

let state = {
  transactions: [],
  filtered: [],
  categoryOverrides: {},
};

function normalizeMerchantKey(title) {
  return (title || "")
    .toLowerCase()
    .replace(/\s*-\s*parcela\s*\d+\s*\/\s*\d+/g, "")
    .replace(/\bparcela\b.*$/g, "")
    .replace(/[^a-z0-9\s*]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function parseCsv(text) {
  const rows = [];
  let row = [];
  let current = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    const next = text[i + 1];

    if (char === '"' && inQuotes && next === '"') {
      current += '"';
      i++;
      continue;
    }

    if (char === '"') {
      inQuotes = !inQuotes;
      continue;
    }

    if (char === "," && !inQuotes) {
      row.push(current);
      current = "";
      continue;
    }

    if ((char === "\n" || char === "\r") && !inQuotes) {
      if (char === "\r" && next === "\n") i++;
      row.push(current);
      current = "";
      if (row.some((cell) => cell.trim() !== "")) rows.push(row);
      row = [];
      continue;
    }

    current += char;
  }

  if (current.length > 0 || row.length > 0) {
    row.push(current);
    if (row.some((cell) => cell.trim() !== "")) rows.push(row);
  }

  return rows;
}

function toNumberPtBr(value) {
  if (typeof value !== "string") return Number(value) || 0;

  const raw = value
    .trim()
    .replace(/\s/g, "")
    .replace("R$", "")
    .replace(/[^\d,.-]/g, "");

  if (!raw) return 0;

  const hasComma = raw.includes(",");
  const hasDot = raw.includes(".");

  // Caso tenha ambos os separadores, o último costuma ser o separador decimal.
  if (hasComma && hasDot) {
    const lastComma = raw.lastIndexOf(",");
    const lastDot = raw.lastIndexOf(".");

    if (lastComma > lastDot) {
      // Ex: 1.234,56 -> 1234.56
      const normalized = raw.replace(/\./g, "").replace(",", ".");
      return Number(normalized) || 0;
    }

    // Ex: 1,234.56 -> 1234.56
    const normalized = raw.replace(/,/g, "");
    return Number(normalized) || 0;
  }

  if (hasComma) {
    // Ex: 12,90 -> 12.90
    return Number(raw.replace(",", ".")) || 0;
  }

  // Ex: 12.90
  return Number(raw) || 0;
}

function inferCategory(title) {
  const t = (title || "").toLowerCase();

  if (/pagamento recebido|crédito|estorno|encerramento de dívida|ajuste/.test(t)) return "Ajuste de fatura";
  if (/uber|99|taxi|trip/.test(t)) return "Transporte";
  if (/ifood|restaurante|panificadora|padaria|lanch|pizza|burger/.test(t)) return "Alimentação";
  if (/steam|xbox|playstation|netflix|spotify|youtube/.test(t)) return "Entretenimento";
  if (/tim|vivo|claro|oi|internet|telefone/.test(t)) return "Telefone/Internet";
  if (/juros|multa|iof|atraso|dívida/.test(t)) return "Encargos financeiros";
  if (/oboticario|loja|mercado|shop|store/.test(t)) return "Compras";

  return "Outros";
}

function resolveCategory(title, overrides = state.categoryOverrides) {
  const key = normalizeMerchantKey(title);
  if (key && overrides[key]) return overrides[key];
  return inferCategory(title);
}

function normalizeTransactions(rows) {
  const [header, ...dataRows] = rows;
  if (!header) return [];

  const headerMap = header.map((h) => h.trim().toLowerCase());
  const dateIdx = headerMap.indexOf("date");
  const titleIdx = headerMap.indexOf("title");
  const amountIdx = headerMap.indexOf("amount");

  if (dateIdx === -1 || titleIdx === -1 || amountIdx === -1) {
    throw new Error("CSV inválido. Esperado: date,title,amount");
  }

  return dataRows
    .filter((r) => r.length >= 3)
    .map((r, index) => {
      const date = (r[dateIdx] || "").trim();
      const title = (r[titleIdx] || "").trim();
      const amount = toNumberPtBr(r[amountIdx]);
      return {
        id: `${date}-${index}-${Math.random().toString(36).slice(2, 8)}`,
        date,
        title,
        amount,
        type: amount < 0 ? "adjustment" : "expense",
        suggestedCategory: inferCategory(title),
        category: resolveCategory(title),
      };
    })
    .sort((a, b) => b.date.localeCompare(a.date));
}

function saveTransactions(transactions, source = "upload") {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(transactions));
  localStorage.setItem(
    META_KEY,
    JSON.stringify({
      source,
      updatedAt: new Date().toISOString(),
      count: transactions.length,
    })
  );
}

function loadTransactions() {
  const raw = localStorage.getItem(STORAGE_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveCategoryOverrides(overrides) {
  localStorage.setItem(CATEGORY_OVERRIDES_KEY, JSON.stringify(overrides || {}));
}

function loadCategoryOverrides() {
  try {
    const parsed = JSON.parse(localStorage.getItem(CATEGORY_OVERRIDES_KEY) || "{}");
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return parsed;
  } catch {
    return {};
  }
}

function applyCategoryOverrides(transactions, overrides = state.categoryOverrides) {
  return transactions.map((t) => {
    const suggestedCategory = t.suggestedCategory || inferCategory(t.title);
    return {
      ...t,
      suggestedCategory,
      category: resolveCategory(t.title, overrides),
    };
  });
}

function readMeta() {
  try {
    return JSON.parse(localStorage.getItem(META_KEY) || "{}");
  } catch {
    return {};
  }
}

function brl(value) {
  return value.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

function formatDate(isoDate) {
  if (!isoDate) return "-";
  const [y, m, d] = isoDate.split("-");
  if (!y || !m || !d) return isoDate;
  return `${d}/${m}/${y}`;
}

function buildMetrics(transactions) {
  const expenses = transactions.filter((t) => t.amount > 0);
  const adjustments = transactions.filter((t) => t.amount < 0);

  const totalExpenses = expenses.reduce((acc, t) => acc + t.amount, 0);
  const totalAdjustments = adjustments.reduce((acc, t) => acc + Math.abs(t.amount), 0);
  const invoiceTotal = totalExpenses - totalAdjustments;

  return [
    { label: "Lançamentos", value: transactions.length, cls: "" },
    { label: "Compras + encargos", value: brl(totalExpenses), cls: "negative" },
    { label: "Acerto mês anterior (-)", value: brl(totalAdjustments), cls: "warning" },
    {
      label: "Total da fatura no período",
      value: brl(invoiceTotal),
      cls: invoiceTotal > 0 ? "negative" : "positive",
    },
  ];
}

function buildInsights(transactions) {
  const insights = [];
  if (!transactions.length) return ["Importe um CSV para gerar insights."];

  const expenses = transactions.filter((t) => t.amount > 0);
  const adjustments = transactions.filter((t) => t.amount < 0);
  const totalExpenses = expenses.reduce((acc, t) => acc + t.amount, 0);
  const totalAdjustments = adjustments.reduce((acc, t) => acc + Math.abs(t.amount), 0);
  const invoiceTotal = totalExpenses - totalAdjustments;

  const sortedByDateAsc = [...transactions].sort((a, b) => a.date.localeCompare(b.date));
  const startDate = sortedByDateAsc[0]?.date;
  const endDate = sortedByDateAsc[sortedByDateAsc.length - 1]?.date;

  if (startDate && endDate) {
    insights.push(`Período analisado: ${formatDate(startDate)} até ${formatDate(endDate)}.`);
  }

  insights.push(
    `Resumo da fatura: ${brl(totalExpenses)} em compras/encargos, ${brl(totalAdjustments)} em acertos (-), total líquido de ${brl(invoiceTotal)}.`
  );

  if (!expenses.length) {
    insights.push("Não há compras/encargos positivos no período filtrado.");
    return insights;
  }

  const byCategory = expenses.reduce((acc, t) => {
    acc[t.category] = (acc[t.category] || 0) + t.amount;
    return acc;
  }, {});

  const topCategory = Object.entries(byCategory).sort((a, b) => b[1] - a[1])[0];
  if (topCategory) {
    const percent = ((topCategory[1] / totalExpenses) * 100).toFixed(1);
    insights.push(`Categoria que mais pesa na fatura: ${topCategory[0]} (${brl(topCategory[1])}, ${percent}% do total).`);
  }

  const topExpense = [...expenses].sort((a, b) => b.amount - a.amount)[0];
  if (topExpense) {
    insights.push(
      `Maior compra individual: ${topExpense.title} em ${formatDate(topExpense.date)} no valor de ${brl(topExpense.amount)}.`
    );
  }

  const byDay = expenses.reduce((acc, t) => {
    acc[t.date] = (acc[t.date] || 0) + t.amount;
    return acc;
  }, {});
  const peakDay = Object.entries(byDay).sort((a, b) => b[1] - a[1])[0];
  if (peakDay) {
    insights.push(`Dia de maior concentração de compras: ${formatDate(peakDay[0])} (${brl(peakDay[1])}).`);
  }

  const avgTicket = totalExpenses / expenses.length;
  insights.push(`Ticket médio das compras: ${brl(avgTicket)} (${expenses.length} lançamentos positivos).`);

  const charges = expenses.filter((t) => t.category === "Encargos financeiros");
  const chargeTotal = charges.reduce((acc, t) => acc + t.amount, 0);
  if (chargeTotal > 0) {
    const p = ((chargeTotal / totalExpenses) * 100).toFixed(1);
    insights.push(`Atenção: encargos financeiros somam ${brl(chargeTotal)} (${p}% da fatura positiva).`);
  }

  const byMerchant = expenses.reduce((acc, t) => {
    const key = normalizeMerchantKey(t.title);
    if (!key) return acc;
    acc[key] = acc[key] || { count: 0, total: 0, sample: t.title };
    acc[key].count += 1;
    acc[key].total += t.amount;
    return acc;
  }, {});

  const recurring = Object.values(byMerchant)
    .filter((m) => m.count >= 2)
    .sort((a, b) => b.total - a.total)[0];

  if (recurring) {
    insights.push(
      `Possível recorrência: ${recurring.sample} apareceu ${recurring.count}x e totalizou ${brl(recurring.total)}.`
    );
  }

  if (totalAdjustments > 0) {
    const coverage = totalExpenses > 0 ? ((totalAdjustments / totalExpenses) * 100).toFixed(1) : "0.0";
    insights.push(
      `Os acertos negativos cobrem ${coverage}% das compras/encargos do período.`
    );
  }

  return insights;
}

function renderMetrics(metrics) {
  elements.metrics.innerHTML = metrics
    .map(
      (m) => `
        <article class="metric">
          <div class="label">${m.label}</div>
          <div class="value ${m.cls}">${m.value}</div>
        </article>
      `
    )
    .join("");
}

function renderInsights(insights) {
  elements.insightsList.innerHTML = insights.map((i) => `<li>${i}</li>`).join("");
}

function renderTransactions(transactions) {
  elements.transactionsBody.innerHTML = transactions
    .map(
      (t) => `
      <tr>
        <td data-label="Data">${formatDate(t.date)}</td>
        <td data-label="Descrição">${t.title}</td>
        <td data-label="Categoria">
          <select class="category-select" data-id="${t.id}" aria-label="Categoria de ${t.title}">
            ${CATEGORY_OPTIONS.map(
              (category) =>
                `<option value="${category}" ${category === t.category ? "selected" : ""}>${category}</option>`
            ).join("")}
          </select>
        </td>
        <td data-label="Valor" class="amount ${t.type}">${brl(t.amount)}</td>
      </tr>
    `
    )
    .join("");
}

function renderCategoryBars(transactions) {
  const expenses = transactions.filter((t) => t.amount > 0 && t.category !== "Ajuste de fatura");
  const totals = expenses.reduce((acc, t) => {
    acc[t.category] = acc[t.category] || { total: 0, count: 0 };
    acc[t.category].total += t.amount;
    acc[t.category].count += 1;
    return acc;
  }, {});

  const sorted = Object.entries(totals).sort((a, b) => b[1].total - a[1].total);
  const max = sorted.length ? sorted[0][1].total : 1;
  const grandTotal = expenses.reduce((acc, t) => acc + t.amount, 0);

  if (!sorted.length) {
    elements.categoryBars.innerHTML = "<p class='status'>Sem gastos positivos para categorizar no filtro atual.</p>";
    return;
  }

  elements.categoryBars.innerHTML = sorted
    .map(([category, data]) => {
      const width = Math.max(3, Math.round((data.total / max) * 100));
      const percent = grandTotal > 0 ? ((data.total / grandTotal) * 100).toFixed(1) : "0.0";
      return `
      <div class="category-item">
        <div class="category-meta">
          <strong>${category}</strong>
          <span>${brl(data.total)} • ${percent}% • ${data.count} item(ns)</span>
        </div>
        <div class="bar"><div style="width: ${width}%"></div></div>
      </div>
    `;
    })
    .join("");
}

function renderAll(transactions) {
  const metrics = buildMetrics(transactions);
  const insights = buildInsights(transactions);
  renderMetrics(metrics);
  renderInsights(insights);
  renderTransactions(transactions);
  renderCategoryBars(transactions);
}

function updateStatusFromMeta(meta, count) {
  if (!count) {
    elements.statusText.textContent = "Nenhum arquivo carregado.";
    return;
  }
  const when = meta.updatedAt ? new Date(meta.updatedAt).toLocaleString("pt-BR") : "-";
  elements.statusText.textContent = `Dados carregados: ${count} lançamentos • origem: ${meta.source || "-"} • atualizado em: ${when}`;
}

async function importCsvText(csvText, sourceLabel) {
  const rows = parseCsv(csvText);
  const normalized = applyCategoryOverrides(normalizeTransactions(rows));
  saveTransactions(normalized, sourceLabel);
  state.transactions = normalized;
  state.filtered = normalized;
  renderAll(state.filtered);
  updateStatusFromMeta(readMeta(), normalized.length);
}

elements.csvFile.addEventListener("change", async (event) => {
  const file = event.target.files?.[0];
  if (!file) return;

  try {
    const text = await file.text();
    await importCsvText(text, `upload:${file.name}`);
  } catch (error) {
    console.error(error);
    elements.statusText.textContent = "Erro ao ler CSV. Verifique o formato.";
  }
});

elements.loadSampleBtn.addEventListener("click", async () => {
  try {
    const response = await fetch("./assets/Nubank_2026-03-24.csv");
    if (!response.ok) throw new Error("Falha ao carregar arquivo de exemplo");
    const text = await response.text();
    await importCsvText(text, "sample:assets/Nubank_2026-03-24.csv");
  } catch (error) {
    console.error(error);
    elements.statusText.textContent =
      "Não foi possível carregar o exemplo automaticamente. Faça upload manual do CSV.";
  }
});

elements.clearStorageBtn.addEventListener("click", () => {
  localStorage.removeItem(STORAGE_KEY);
  localStorage.removeItem(META_KEY);
  localStorage.removeItem(CATEGORY_OVERRIDES_KEY);
  state.transactions = [];
  state.filtered = [];
  state.categoryOverrides = {};
  renderAll([]);
  updateStatusFromMeta({}, 0);
});

elements.transactionsBody.addEventListener("change", (event) => {
  const target = event.target;
  if (!(target instanceof HTMLSelectElement)) return;
  if (!target.classList.contains("category-select")) return;

  const transactionId = target.dataset.id;
  const selectedCategory = target.value;
  const tx = state.transactions.find((t) => t.id === transactionId);
  if (!tx) return;

  const key = normalizeMerchantKey(tx.title);
  if (!key) return;

  state.categoryOverrides[key] = selectedCategory;
  saveCategoryOverrides(state.categoryOverrides);

  state.transactions = applyCategoryOverrides(state.transactions, state.categoryOverrides);

  const q = (elements.searchInput.value || "").trim().toLowerCase();
  state.filtered = !q
    ? state.transactions
    : state.transactions.filter((t) => `${t.title} ${t.category}`.toLowerCase().includes(q));

  const meta = readMeta();
  saveTransactions(state.transactions, meta.source || "upload");
  renderAll(state.filtered);
  updateStatusFromMeta(readMeta(), state.transactions.length);
});

elements.searchInput.addEventListener("input", (event) => {
  const q = (event.target.value || "").trim().toLowerCase();
  if (!q) {
    state.filtered = state.transactions;
  } else {
    state.filtered = state.transactions.filter((t) =>
      `${t.title} ${t.category}`.toLowerCase().includes(q)
    );
  }

  renderAll(state.filtered);
});

(function init() {
  state.categoryOverrides = loadCategoryOverrides();
  const loaded = applyCategoryOverrides(loadTransactions(), state.categoryOverrides);
  const meta = readMeta();
  state.transactions = loaded;
  state.filtered = loaded;
  renderAll(loaded);
  updateStatusFromMeta(meta, loaded.length);
})();
