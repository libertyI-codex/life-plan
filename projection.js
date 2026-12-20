"use strict";

// 日付は端末のタイムゾーンに左右されない暦日として比較する。
function validPlanDate(value) {
  return typeof value === "string" && /^(19\d\d|20\d\d|21\d\d|2200)-\d\d-\d\d$/.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
}

function planMonth(year, month) {
  return year + "-" + String(month).padStart(2, "0");
}

function installmentDate(year, month, day) {
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return planMonth(year, month) + "-" + String(Math.min(last, day)).padStart(2, "0");
}

const remainderLabels = {
  salary: "残り給与", bonus: "残り賞与", allowance: "残り手当",
  otherIncome: "残りその他収入", monthly: "残り生活費等", annual: "残り毎年支出"
};

function validateProjection(data) {
  const { settings, mortgage = {}, balanceSnapshots = [] } = data;
  if ("baseDate" in settings) {
    requireValid(validPlanDate(settings.baseDate) && Number(settings.baseDate.slice(0, 4)) === settings.baseYear,
      "基準日と基準年が一致しません。資産設定から基準日を確認してください");
  }
  if ("remaining" in settings) {
    const values = settings.remaining;
    checkObject(values, "残り収支");
    requireValid(settings.baseDate && values.forDate === settings.baseDate, "残り収支の基準日が一致しません");
    for (const [key, label] of Object.entries(remainderLabels)) {
      if (values[key] != null) {
        checkNumber(values[key], label);
        requireValid(!settings.baseDate.endsWith("-12-31") || !values[key], "年末時点の残り収支は0円です");
      }
    }
  }
  for (const event of data.events) {
    if ("paid" in event) requireValid(typeof event.paid === "boolean", "イベント支払状態が不正です");
    if (hasValue(event.scheduledMonth)) checkNumber(event.scheduledMonth, "予定月", 1, 12);
    if (hasValue(event.scheduledDay)) {
      requireValid(hasValue(event.scheduledMonth), "予定日には予定月も必要です");
      const year = getEventYear(event, data);
      checkNumber(event.scheduledDay, "予定日", 1, new Date(Date.UTC(year, event.scheduledMonth, 0)).getUTCDate());
    }
  }
  const { expenseMode = "manual", paymentDay = 27, linkedItemId = "", rateChanges = [], prepayments = [] } = mortgage;
  requireValid(["manual", "auto"].includes(expenseMode) && typeof linkedItemId === "string", "返済管理方式が不正です");
  checkNumber(paymentDay, "返済日", 1, 31);
  requireValid(expenseMode !== "auto" || !linkedItemId || data.expenses.monthlyItems?.some(item => item.id === linkedItemId),
    "連動する毎月支出を選び直してください");
  checkRows(rateChanges, "金利変更");
  checkRows(prepayments, "繰上返済");
  const months = new Set();
  for (const change of rateChanges) {
    requireValid(typeof change.month === "string" && validPlanDate(change.month + "-01") && !months.has(change.month),
      "金利変更の年月が不正または重複しています");
    months.add(change.month);
    checkNumber(change.rate, "変更後年利", 0, 100, true);
    if (change.payment != null) checkNumber(change.payment, "変更後返済額");
  }
  for (const payment of prepayments) {
    requireValid(typeof payment.month === "string" && validPlanDate(payment.month + "-01"), "繰上返済の年月が不正です");
    checkNumber(payment.amount, "繰上返済額", 1);
  }
  checkRows(balanceSnapshots, "資産履歴");
  const dates = new Set();
  for (const row of balanceSnapshots) {
    requireValid(validPlanDate(row.baseDate) && !dates.has(row.baseDate), "履歴の基準日が不正または重複しています");
    dates.add(row.baseDate);
    for (const key of ["createdAt", "updatedAt"]) {
      requireValid(typeof row[key] === "string" && Number.isFinite(Date.parse(row[key])), "履歴の日時が不正です");
    }
    for (const key of ["cashAccounts", "investmentItems"]) {
      checkRows(row[key], "履歴の内訳");
      for (const item of row[key]) checkNumber(item.amount, "履歴の金額");
    }
    for (const key of ["cash", "investments", "otherAssets", "mortgageBalance", "liabilities", "totalAssets"]) {
      checkNumber(row[key], "履歴の金額");
    }
    if (row.otherLiabilities !== null) checkNumber(row.otherLiabilities, "その他負債");
    const totals = snapshotTotals(row);
    requireValid(Object.keys(totals).every(key => row[key] === totals[key]), "資産履歴の内訳と合計が一致しません");
  }
}

// 期中の未確認額は翌月以降の月数で概算。賞与・毎年支出は日割りしない。
function monthlyBudget(data) {
  const m = data.mortgage;
  const linked = m?.expenseMode === "auto" && data.expenses.monthlyItems.find(item => item.id === m.linkedItemId);
  return calculateMonthlyExpenseTotal(data) - (linked ? linked.amount : 0);
}

function estimateRemainder(data) {
  const date = data.settings.baseDate;
  const months = 12 - Number(date.slice(5, 7));
  const income = data.income;
  const end = date.endsWith("-12-31");
  return {
    salary: Math.round(toNumber(income.salary) * months / 12),
    bonus: end ? 0 : toNumber(income.bonus),
    allowance: Math.round(toNumber(income.allowance) * months / 12),
    otherIncome: end ? 0 : toNumber(income.otherIncome),
    monthly: monthlyBudget(data) * months,
    annual: end ? 0 : calculateAnnualExpenseItemTotal(data)
  };
}

function remainingCashFlow(data) {
  const amounts = estimateRemainder(data);
  const { remaining, baseDate } = data.settings;
  let approximate = false;
  for (const key of Object.keys(amounts)) {
    if (remaining?.forDate === baseDate && remaining[key] != null) amounts[key] = remaining[key];
    else approximate = true;
  }
  return { income: amounts.salary + amounts.bonus + amounts.allowance + amounts.otherIncome,
    expenses: amounts.monthly + amounts.annual, approximate: approximate && !baseDate.endsWith("-12-31") };
}

// 月だけ指定されたイベントはその月末、未定なら年末に支払う前提。
function isPendingEvent(event, year, baseDate) {
  return !event.paid && (!baseDate ||
    installmentDate(year, event.scheduledMonth || 12, event.scheduledDay || 31) > baseDate);
}

// 利息と残高は丸めずに翌月へ。繰上返済は通常返済後の残高を上限とする。
function projectMortgage(data, { withoutPrepayments = false, extend = false } = {}) {
  const { baseDate, baseYear = data.settings.startYear, endYear } = data.settings;
  const loan = data.mortgage || {};
  const changes = new Map((loan.rateChanges || []).map(row => [row.month, row]));
  const extras = new Map();
  if (!withoutPrepayments) {
    for (const row of loan.prepayments || []) extras.set(row.month, (extras.get(row.month) || 0) + row.amount);
  }
  let rate = toNumber(loan.annualInterestRate);
  let payment = toNumber(loan.monthlyPayment);
  let balance = toNumber(loan.currentBalance);
  let payoff = null;
  let totalInterest = 0;
  let insufficient = "";
  const warnings = [];
  const years = [];
  const limit = extend ? Math.max(endYear, baseYear + 99) : endYear;
  for (let year = baseYear; year <= limit; year++) {
    if (year > endYear && !balance) break;
    const start = balance;
    let principal = 0, interest = 0, regular = 0, extra = 0;
    const months = [];
    for (let month = 1; month <= 12; month++) {
      const date = installmentDate(year, month, loan.paymentDay || 27);
      if (baseDate && date <= baseDate) continue;
      const key = date.slice(0, 7);
      const requested = extras.get(key) || 0;
      if (!balance) {
        if (requested) warnings.push(key + " は完済後のため繰上返済は0円です。");
        continue;
      }
      const change = changes.get(key);
      if (change) {
        rate = change.rate;
        payment = change.payment ?? payment;
      }
      const opening = balance;
      const fee = balance * (rate / 100 / 12);
      const paid = Math.min(payment, balance + fee);
      if (payment <= fee && !insufficient) {
        insufficient = key;
        warnings.push(key + " の返済額が利息以下です。未払利息は元加せず、完済見込みは未確定とします。");
      }
      const repaid = Math.min(balance, Math.max(0, payment - fee));
      balance -= repaid;
      const prepaid = Math.min(balance, requested);
      if (requested > balance) warnings.push(key + " の繰上返済は残高を超えるため残高までに制限しました。");
      balance -= prepaid;
      if (balance < 1e-7) {
        balance = 0;
        payoff = key;
      }
      principal += repaid;
      interest += fee;
      regular += paid;
      extra += prepaid;
      months.push({ date, opening, rate, payment: paid, interest: fee, principal: repaid, prepayment: prepaid, balance });
    }
    totalInterest += interest;
    years.push({ year, months, mortgageStartBalance: Math.round(start), mortgageEndBalance: Math.round(balance),
      mortgageAnnualPrincipal: Math.round(principal), mortgageAnnualInterest: Math.round(interest),
      mortgageAnnualPayment: Math.round(regular), mortgagePrepayment: Math.round(extra) });
  }
  return { years, warnings, payoff: insufficient ? null : payoff, insufficient, totalInterest: Math.round(totalInterest) };
}

// 旧負債の内訳が未確認なら、その他負債はnullのまま元の負債合計を保つ。
function snapshotTotals(row) {
  const sum = list => list.reduce((total, item) => total + item.amount, 0);
  const cash = sum(row.cashAccounts);
  const investments = sum(row.investmentItems);
  const totalAssets = cash + investments + row.otherAssets;
  const liabilities = row.otherLiabilities === null ? row.liabilities : row.mortgageBalance + row.otherLiabilities;
  return { cash, investments, totalAssets, liabilities, netAssets: totalAssets - liabilities };
}

function snapshotInputs(data) {
  return {
    baseDate: data.settings.baseDate, cashAccounts: data.assets.cashAccounts, investmentItems: data.assets.investmentItems,
    otherAssets: data.assets.otherAssets ?? 0, mortgageBalance: data.mortgage.currentBalance,
    otherLiabilities: data.assets.otherLiabilities ?? null, liabilities: calculateLiabilities(data)
  };
}

function writeSnapshot(data, values, editId) {
  const rows = data.balanceSnapshots;
  const old = rows.find(row => row.id === editId);
  requireValid(!editId || old, "対象の履歴がありません");
  requireValid(!rows.some(row => row !== old && row.baseDate === values.baseDate), "同じ基準日の履歴があります。既存の履歴を編集してください");
  const now = new Date().toISOString();
  const row = { ...cloneData(values), ...snapshotTotals(values), id: old?.id || createId("snapshot"),
    createdAt: old?.createdAt || now, updatedAt: now };
  if (old) rows[rows.indexOf(old)] = row;
  else rows.push(row);
}

// 保存候補内だけを更新。収支・金利の変更やロード、復元からは記録しない。
function recordAssetChange(data, previous, memo) {
  const input = snapshotInputs(data);
  if (!input.baseDate) return;
  const old = data.balanceSnapshots.find(row => row.baseDate === input.baseDate);
  const changed = JSON.stringify(input) !== JSON.stringify(snapshotInputs(previous));
  if (!changed) {
    if (old && memo !== (old.memo ?? "")) writeSnapshot(data, { ...old, memo }, old.id);
    return;
  }
  writeSnapshot(data, { ...input, memo }, old?.id);
}

function monthNumber(date) {
  return Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7)) - 1;
}

// 降順の最初の一致が対象月（または前年）の最終実績。
function compareSnapshots(sorted) {
  const latest = sorted[0];
  const month = monthNumber(latest.baseDate);
  const year = Number(latest.baseDate.slice(0, 4));
  return [sorted[1], ...[1, 12].map(offset => sorted.find(row => monthNumber(row.baseDate) === month - offset)),
    sorted.find(row => Number(row.baseDate.slice(0, 4)) === year - 1)];
}
