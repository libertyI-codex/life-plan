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
  otherIncome: "残りその他収入", monthly: "残り毎月支出", annual: "残り毎年支出"
};

// 分割予定は年額の内訳。未配分分は要確認とし、超過したまま保存させない。
function validateInstallments(rows, budget, label) {
  if (rows === undefined) return;
  checkRows(rows, label + "の予定", false);
  let allocated = 0;
  for (const row of rows) {
    checkNumber(row.amount, label + "の分割額", 1);
    if (row.month != null) checkNumber(row.month, label + "の予定月", 1, 12);
    if (row.day != null) {
      requireValid(row.month != null, label + "の予定日には月も必要です");
      checkNumber(row.day, label + "の予定日", 1, new Date(Date.UTC(2000, row.month, 0)).getUTCDate());
    }
    if (row.settledOn != null) requireValid(validPlanDate(row.settledOn), label + "の確認日が不正です");
    allocated += row.amount;
  }
  requireValid(allocated <= (budget ?? 0), label + "の分割額の合計が年額を超えています");
}

function validateProjection(data) {
  const { settings, mortgage = {}, balanceSnapshots = [] } = data;
  validateInstallments(data.income.bonusSchedule, data.income.bonus, "賞与");
  validateInstallments(data.income.otherIncomeSchedule, data.income.otherIncome, "その他収入");
  for (const item of data.expenses.annualItems || []) {
    validateInstallments(item.schedule, item.amount, item.name || "毎年支出");
  }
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
    if ("excluded" in event) requireValid(typeof event.excluded === "boolean", "イベントの計算対象外指定が不正です");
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
  if ("interestRounding" in mortgage) {
    requireValid(["legacy", "floor"].includes(mortgage.interestRounding), "住宅ローンの利息の端数処理が不正です");
  }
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

// 返済予定表で計上する明細だけを月額から除く。手動入力した元の明細は残す。
function monthlyBudget(data) {
  const m = data.mortgage;
  const linked = m?.expenseMode === "auto" && data.expenses.monthlyItems.find(item => item.id === m.linkedItemId);
  return calculateMonthlyExpenseTotal(data) - (linked ? linked.amount : 0);
}

function annualBudget(data) {
  return monthlyBudget(data) * 12 + calculateAnnualExpenseItemTotal(data);
}

// 月だけでも基準月と異なれば判定可能。同月の日付空欄や年だけの予定は推測しない。
function scheduleStatus(baseDate, month, day) {
  if (baseDate.endsWith("-12-31")) return "対象期間終了";
  if (!month) return "要確認";
  const baseMonth = Number(baseDate.slice(5, 7));
  if (month === baseMonth && !day) return "要確認";
  return installmentDate(Number(baseDate.slice(0, 4)), month, day || 1) <= baseDate
    ? "基準日以前" : "予定";
}

function eventStatus(event, year, baseDate) {
  if (event.excluded) return "計算対象外";
  if (event.paid) return "支払済み";
  if (!baseDate || year > Number(baseDate.slice(0, 4))) return "支払予定";
  if (year < Number(baseDate.slice(0, 4))) return "基準日以前";
  const status = scheduleStatus(baseDate, event.scheduledMonth, event.scheduledDay);
  return status === "予定" ? "支払予定" : status;
}

function isPendingEvent(event, year, baseDate) {
  return eventStatus(event, year, baseDate) === "支払予定";
}

// 確認日は取引日ではない。同じ年で確認日以降の基準日に限り確認済みと扱う。
function settledBy(row, date) {
  return Boolean(date && row.settledOn && row.settledOn.slice(0, 4) === date.slice(0, 4) && row.settledOn <= date);
}

// 確認済みの予定と、基準日の翌日以降に発生する予定を区別する。
function installmentStatus(row, date) {
  if (settledBy(row, date)) return "確認済み";
  return scheduleStatus(date, row.month, row.day);
}

function remainingCashFlow(data) {
  const { baseDate, remaining } = data.settings;
  const year = Number(baseDate.slice(0, 4));
  const end = baseDate.endsWith("-12-31");
  const months = 12 - Number(baseDate.slice(5, 7));
  const { income, expenses } = data;
  const amounts = {};
  const sources = {};
  const checks = [];
  const manual = remaining?.forDate === baseDate ? remaining : {};

  // 0円は確定額。空欄の場合だけ予定や概算を利用する。
  function apply(key, fallback, source = "自動計算") {
    if (end) {
      amounts[key] = 0;
      sources[key] = "自動計算";
    } else if (manual[key] != null) {
      amounts[key] = manual[key];
      sources[key] = "手入力";
    } else {
      const before = checks.length;
      amounts[key] = fallback();
      sources[key] = checks.length > before ? "要確認" : source;
    }
  }

  function scheduledAmount(key, label, budget, rows = []) {
    let unallocated = toNumber(budget);
    let pending = 0;
    for (const row of rows) {
      unallocated -= row.amount;
      const status = installmentStatus(row, baseDate);
      if (status === "予定") pending += row.amount;
      if (status === "要確認") checks.push({ key, label: label + (row.month ? "（" + row.month + "月・日付未定）" : "（月未定）"), amount: row.amount });
    }
    if (unallocated > 0) checks.push({ key, label: label + "（時期未設定）", amount: unallocated });
    return pending;
  }

  apply("salary", () => Math.round(toNumber(income.salary) * months / 12), "概算");
  apply("allowance", () => Math.round(toNumber(income.allowance) * months / 12), "概算");
  apply("monthly", () => monthlyBudget(data) * months, "概算");
  apply("bonus", () => scheduledAmount("bonus", "賞与", income.bonus, income.bonusSchedule));
  apply("otherIncome", () => scheduledAmount("otherIncome", "その他収入", income.otherIncome, income.otherIncomeSchedule));
  apply("annual", () => (expenses.annualItems || []).reduce((sum, item) =>
    sum + scheduledAmount("annual", item.name || "毎年支出", item.amount, item.schedule), 0));

  const events = [];
  for (const event of data.events || []) {
    if (getEventYear(event, data) !== year) continue;
    const status = eventStatus(event, year, baseDate);
    if (status === "支払予定") events.push(event);
    if (status === "要確認") checks.push({ key: "events", label: event.name + "（イベント）", amount: event.amount });
  }
  return {
    amounts, sources, checks, events,
    approximate: Object.values(sources).includes("概算"),
    income: amounts.salary + amounts.bonus + amounts.allowance + amounts.otherIncome,
    expenses: amounts.monthly + amounts.annual
  };
}

// 受取・支払済みも含む登録年額。基準日以前のローン返済実績は保存されていないため、
// 経過した返済日数分のみ登録月額で参考計上する。予測への加算は行わない。
function annualReference(data, loanYear) {
  const { baseDate, baseYear } = data.settings;
  const loan = data.mortgage;
  const income = calculateAnnualIncome(data, baseYear);
  const events = data.events.filter(event => !event.excluded && getEventYear(event, data) === baseYear);
  const eventExpenses = sumFinanceItems(events);
  const prepayment = sumFinanceItems((loan.prepayments || []).filter(row => row.month.startsWith(baseYear + "-")));
  let regular = annualBudget(data);
  let elapsed = 0;
  if (loan.expenseMode === "auto") {
    for (let month = 1; month <= 12; month++) {
      if (installmentDate(baseYear, month, loan.paymentDay || 27) <= baseDate) elapsed++;
    }
    regular += elapsed * loan.monthlyPayment + loanYear.mortgageAnnualPayment;
  }
  const total = regular + eventExpenses + prepayment;
  return { income, regular, eventExpenses, events, prepayment, total, balance: income - total, elapsed };
}

// 金利が変わったときだけ月利を作り直す。従来方式は演算順も変えない。
function mortgageInterestCalculator(rate, rounding) {
  if (rounding !== "floor") {
    const monthlyRate = rate / 100 / 12;
    return balance => balance * monthlyRate;
  }

  // 検証済みの年利（0〜100%）を十進数の分数にする。整数円の境界で
  // 浮動小数点誤差による切り捨て過ぎを防ぐ。BigInt は計算中だけ使用。
  const [decimal, exponent = "0"] = String(rate).split("e");
  const [whole, fraction = ""] = decimal.split(".");
  const numerator = BigInt(whole + fraction);
  const denominator = 1200n * 10n ** BigInt(fraction.length - Number(exponent));
  return balance => Number(BigInt(balance) * numerator / denominator);
}

// 返済日前の残高から利息を確定し、通常返済、繰上返済の順に残高を更新する。
function projectMortgage(data, { withoutPrepayments = false, extend = false } = {}) {
  const { baseDate, baseYear = data.settings.startYear, endYear } = data.settings;
  const loan = data.mortgage || {};
  const changes = new Map((loan.rateChanges || []).map(row => [row.month, row]));
  const extras = new Map();
  if (!withoutPrepayments) {
    for (const row of loan.prepayments || []) extras.set(row.month, (extras.get(row.month) || 0) + row.amount);
  }
  let rate = toNumber(loan.annualInterestRate);
  let interestFor = mortgageInterestCalculator(rate, loan.interestRounding);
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
        interestFor = mortgageInterestCalculator(rate, loan.interestRounding);
        payment = change.payment ?? payment;
      }
      const opening = balance;
      const fee = interestFor(opening);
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
