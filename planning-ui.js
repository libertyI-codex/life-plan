"use strict";

function optionalAmount(id) {
  return getInputValue(id) === "" ? null : getInputNumber(id);
}

function planButton(label, handler, className = "secondary-button small-button") {
  const button = createTextElement("button", className, label);
  button.type = "button";
  button.addEventListener("click", handler);
  return button;
}

function planDetails(label, id) {
  const details = document.createElement("details");
  details.className = "plan-details";
  if (id) details.id = id;
  details.append(createTextElement("summary", "", label));
  return details;
}

function planGrid(...fields) {
  const grid = document.createElement("div");
  grid.className = "form-grid plan-grid";
  grid.append(...fields);
  return grid;
}

// 各予定は親の年間金額の内訳。日付と金額を同じ行で編集する。
function appendScheduleEditor(parent, label, rows = [], budget, key = "") {
  const box = planDetails(label + "予定・分割", key ? "schedule-" + key : "");
  box.classList.add("schedule-box");
  const summary = box.querySelector("summary");
  const list = createTextElement("div", "schedule-list", "");
  const note = createTextElement("p", "list-memo", "");
  box.append(createTextElement("p", "list-memo", "年額の内訳です。基準日と同月なら日も入力。済みの指定は基準年のみ有効です。"), list, note);
  box.update = () => {
    const allocated = sumFinanceItems(collectInstallments(box));
    const difference = toNumber(budget.value) - allocated;
    summary.textContent = label + "予定・分割（" + list.childElementCount + "件）";
    note.className = difference < 0 ? "review-note" : "list-memo";
    note.textContent = "予定合計 " + formatYen(allocated) + " ／ " +
      (difference < 0 ? "年額超過 " : "未配分 ") + formatYen(Math.abs(difference));
  };

  const add = entry => {
    const id = createId("installment");
    const row = createTextElement("div", "schedule-entry", "");
    const number = (field, title, max) => {
      const fieldBox = createEventNumberField(id + "-" + field, title, field === "amount", "", entry[field]);
      const input = fieldBox.querySelector("input");
      input.min = "1";
      if (max) input.max = String(max);
      input.dataset.part = field;
      return fieldBox;
    };
    const done = createCheckboxField(id + "-settled", key ? "受取済み" : "支払済み", false);
    const checkbox = done.querySelector("input");
    row.dataset.settledOn = entry.settledOn || "";
    checkbox.addEventListener("input", () => {
      row.dataset.settledOn = checkbox.checked ? getInputValue("balance-date") : "";
    });
    row.append(number("month", "月", 12), number("day", "日（任意）", 31), number("amount", "金額（円）"),
      done, createTextElement("span", "installment-status", ""), planButton("予定を削除", () => {
        row.remove();
        markDraft(box.closest("form"));
      }, "danger-button small-button"));
    list.append(row);
  };
  rows.forEach(add);
  box.append(planButton(label + "予定を追加", () => {
    const left = toNumber(budget.value) - sumFinanceItems(collectInstallments(box));
    add({ amount: left > 0 ? left : null });
    markDraft(box.closest("form"));
    list.lastElementChild.querySelector("input").focus();
  }));
  parent.append(box);
}

function readInstallment(row) {
  const [month, day, amount] = Array.from(row.querySelectorAll("[data-part]"),
    input => input.value === "" ? null : Number(input.value));
  return { month, day, amount, settledOn: row.dataset.settledOn || null };
}

function collectInstallments(parent) {
  return Array.from(parent.querySelectorAll(".schedule-entry"), readInstallment);
}

function readIncomeSchedules(income) {
  for (const key of ["bonus", "otherIncome"]) {
    const rows = collectInstallments(getElement("schedule-" + key));
    if (rows.length) income[key + "Schedule"] = rows;
    else delete income[key + "Schedule"];
  }
}

function readRemainingFields(date) {
  const values = { forDate: date };
  for (const key of Object.keys(remainderLabels)) {
    values[key] = date.endsWith("-12-31") ? 0 : optionalAmount("remaining-" + key);
  }
  return values;
}

// 年末資産に足していない項目を、金額と解消方法付きで知らせる。
function reviewList(checks) {
  const box = createTextElement("div", "review-note", "");
  if (!checks.length) {
    box.hidden = true;
    return box;
  }
  box.append(createTextElement("strong", "", "要確認 " + checks.length + "件 · 暫定（未計上）"));
  for (const item of checks) box.append(amountRow(item.label, item.amount));
  if (checks.some(item => item.key !== "events")) {
    box.append(createTextElement("p", "", "家計入力で残額か予定を指定してください。受取・支払済みなら残額は0円です。"));
  }
  if (checks.some(item => item.key === "events")) {
    box.append(createTextElement("p", "", "イベント設定で予定日・支払済み・計算対象外を確認してください。"));
  }
  return box;
}

function showProvisionalNotice(container, result) {
  if (!container) return;
  container.querySelector(":scope > .provisional-note")?.remove();
  if (result?.provisional) {
    container.prepend(createTextElement("p", "review-note provisional-note",
      "暫定：基準年の要確認分を除いた見込みです。"));
  }
}

// 基準日の変更で別の日の残額を流用しない。空欄は概算、0は確認済みの0円。
function appendBaseDateEditor(form) {
  const { baseDate, remaining } = lifePlanData.settings;
  const dateField = createDateField("balance-date", "資産残高の基準日（取引終了時点）", false, baseDate);
  const date = dateField.querySelector("input");
  date.min = "1900-01-01";
  date.max = "2200-12-31";
  const today = planButton("今日", () => {
    date.value = getTodayDateString();
    date.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const bar = createTextElement("div", "balance-date-row", "");
  bar.append(dateField, today);
  const memo = createTextField("snapshot-memo", "この基準日の履歴メモ", false,
    lifePlanData.balanceSnapshots.find(row => row.baseDate === baseDate)?.memo || "");
  const memoInput = memo.querySelector("input");
  memoInput.dataset.original = memoInput.value;
  const details = planDetails("年内の残り収支", "remaining-editor");
  const grid = planGrid();
  for (const [key, label] of Object.entries(remainderLabels)) {
    const field = createEventNumberField("remaining-" + key, label + "（円）", false, "", remaining?.[key]);
    const input = field.querySelector("input");
    input.min = "0";
    const source = createTextElement("span", "remaining-source", "");
    source.id = "source-" + key;
    input.setAttribute("aria-describedby", source.id);
    field.append(source);
    if (["bonus", "otherIncome", "annual"].includes(key)) {
      const action = { bonus: "受取済み（0円）", annual: "支払済み（0円）", otherIncome: "その他収入を受取済み（0円）" };
      field.append(planButton(action[key], () => {
        input.value = "0";
        input.dispatchEvent(new Event("input", { bubbles: true }));
      }));
    }
    grid.append(field);
  }
  const note = createTextElement("p", "list-memo", "");
  note.id = "remaining-note";
  const pending = createTextElement("p", "list-meta", "");
  pending.id = "remaining-events";
  const review = createTextElement("div", "", "");
  review.id = "remaining-review";
  const previous = createTextElement("p", "list-memo", "");
  previous.hidden = true;
  details.append(createTextElement("p", "list-memo",
    "給与・手当・毎月支出は翌月からの概算です。今月分を含めた残額の手入力を優先します。空欄は自動判定、0円は確定です。"),
    note, previous, review, grid, pending);
  date.dataset.previous = date.value;
  date.addEventListener("input", () => {
    if (date.dataset.previous === date.value) return;
    const priorDate = date.dataset.previous;
    const prior = Object.entries(remainderLabels).filter(([key]) => getInputValue("remaining-" + key) !== "")
      .map(([key, label]) => label + " " + formatYen(getInputNumber("remaining-" + key)));
    if (priorDate && prior.length && !priorDate.endsWith("-12-31")) {
      previous.textContent = priorDate + " の手入力（再確認・未反映）：" + prior.join(" ／ ");
      previous.hidden = false;
    }
    date.dataset.previous = date.value;
    for (const input of grid.querySelectorAll("input")) input.value = "";
    memoInput.value = lifePlanData.balanceSnapshots.find(row => row.baseDate === date.value)?.memo || "";
    memoInput.dataset.original = memoInput.value;
    details.open = Boolean(date.value);
  });
  form.append(bar, createTextElement("p", "list-memo",
    "空欄なら基準年の年初。日付を指定すると、資産変更時に同日の履歴を更新します。"),
    memo, details);
}

// 返済額の除外先には利用者が選んだ項目IDのみを使う。明細の追加・改名にも追従。
function refreshProjectionInputs(items = collectFinanceItems("finance-monthly-items-list", "monthly")) {
  const select = getElement("loan-linked-item");
  if (!select) return "";
  const auto = getInputValue("loan-expense-mode") === "auto";
  const selected = select.value;
  const entries = items.map(row => [row.id, row.name + " " + formatYen(row.amount)]);
  const signature = JSON.stringify(entries);
  if (select.dataset.rows !== signature) {
    select.dataset.rows = signature;
    select.replaceChildren(new Option("項目を選択", ""), new Option("手動の明細なし", "none"));
    for (const [id, name] of entries) select.add(new Option(name, "item:" + id));
    select.value = selected;
    if (select.selectedIndex < 0) select.value = "";
  }
  select.required = auto;
  select.disabled = !auto;
  const linkedItemId = auto && select.value.startsWith("item:") ? select.value.slice(5) : "";
  const date = getInputValue("balance-date");
  const details = getElement("remaining-editor");
  const end = date.endsWith("-12-31");
  details.hidden = !date;
  const memo = getElement("snapshot-memo");
  memo.parentNode.hidden = !date;
  for (const box of getElement("finance-form").querySelectorAll(".schedule-box")) {
    for (const row of box.querySelectorAll(".schedule-entry")) {
      const input = row.querySelector("input[type=checkbox]");
      input.disabled = !date;
      const status = date ? installmentStatus(readInstallment(row), date) : "";
      input.checked = status === "確認済み";
      const note = row.querySelector(".installment-status");
      note.textContent = status === "予定" ? "基準日後" : status;
      note.classList.toggle("needs-review", status === "要確認");
    }
    box.update();
  }
  if (!date) return linkedItemId;

  const preview = {
    settings: { baseDate: date, remaining: readRemainingFields(date) },
    family: lifePlanData.family, events: lifePlanData.events,
    income: { salary: getInputNumber("finance-income-salary"), bonus: getInputNumber("finance-income-bonus"),
      allowance: getInputNumber("finance-income-allowance"), otherIncome: getInputNumber("finance-income-other-income") },
    expenses: { monthlyItems: items, annualItems: collectFinanceItems("finance-annual-items-list", "annual") },
    mortgage: { expenseMode: auto ? "auto" : "manual", linkedItemId }
  };
  readIncomeSchedules(preview.income);
  const flow = remainingCashFlow(preview);
  for (const [key, value] of Object.entries(flow.amounts)) {
    const input = getElement("remaining-" + key);
    input.placeholder = formatYen(value);
    input.disabled = end;
    const source = getElement("source-" + key);
    source.textContent = flow.sources[key] + " · " + formatYen(value);
    source.classList.toggle("needs-review", flow.sources[key] === "要確認");
  }
  const year = Number(date.slice(0, 4));
  for (const button of details.querySelectorAll("button")) button.hidden = end;
  getElement("remaining-events").textContent = "支払予定（イベント設定で変更）：" +
    (flow.events.map(event => event.name + " " + formatYen(event.amount)).join("、") || "なし");
  getElement("remaining-review").replaceChildren(reviewList(flow.checks));
  details.querySelector("summary").textContent = "年内の残り収支" + (end ? "（年末・0円）" :
    flow.checks.length ? "（暫定・要確認" + flow.checks.length + "件）" : flow.approximate ? "（概算を含む）" : "");
  getElement("remaining-note").textContent = (auto ? "残り毎月支出には自動連動の返済分を含めないでください。 " : "") +
    (year > lifePlanData.settings.startYear ? "計算開始年を" + year + "年に進めます。 " : "") +
    "日付変更時は残額とローン残高・金利・返済額を再確認してください。";
  return linkedItemId;
}

function appendLoanEditor(form, mortgage) {
  const auto = mortgage.expenseMode === "auto";
  const mode = createSelectField("loan-expense-mode", "住宅ローン支出", [
    { value: "manual", label: "手動管理（毎月支出の入力額）" },
    { value: "auto", label: "返済予定表と自動連動" }
  ], mortgage.expenseMode);
  const selected = mortgage.linkedItemId ? "item:" + mortgage.linkedItemId : auto ? "none" : "";
  const linked = createSelectField("loan-linked-item", "置き換える毎月支出", [{ value: selected, label: "" }], selected);
  const day = createNumberField("loan-payment-day", "毎月の返済日（月末は31）", mortgage.paymentDay, 1, 1);
  Object.assign(day.querySelector("input"), { required: true, max: "31" });
  const card = form.lastElementChild;
  card.classList.add("loan-card");
  const rounding = createSelectField("loan-interest-rounding", "利息の端数処理", [
    { value: "legacy", label: "従来方式" },
    { value: "floor", label: "毎月1円未満切り捨て" }
  ], mortgage.interestRounding);
  card.append(planGrid(mode, linked, day, rounding), createTextElement("p", "list-memo",
    "自動連動は指定した明細を除き、完済月までの実際の返済予定額を加算。手動では完済後も明細額が続きます。繰上返済はどちらでも別に控除します。"));
  for (const field of [mode, linked]) {
    field.addEventListener("change", () => {
      const monthly = getElement("remaining-monthly");
      if (monthly) monthly.value = "";
    });
  }
  appendLoanRows(card, "rateChanges", "金利変更", mortgage.rateChanges);
  appendLoanRows(card, "prepayments", "繰上返済", mortgage.prepayments);
}

function appendLoanRows(card, key, label, values) {
  const rates = key === "rateChanges";
  const panel = planDetails(label + "予定（" + values.length + "件）", "loan-" + key);
  const list = createTextElement("div", "loan-rows", "");
  const addRow = value => {
    const row = planGrid();
    const prefix = createId("loan");
    row.dataset.itemId = value.id || prefix;
    const month = createTextField(prefix + "-month", rates ? "適用開始年月" : "返済年月", true, "");
    Object.assign(month.querySelector("input"), { type: "month", value: value.month || "", placeholder: "YYYY-MM" });
    row.append(month);
    if (rates) {
      const rate = createEventNumberField(prefix + "-rate", "変更後の年利（%）", true, "", value.rate);
      Object.assign(rate.querySelector("input"), { step: "any", inputMode: "decimal", min: "0", max: "100" });
      row.append(rate, createEventNumberField(prefix + "-payment", "毎月返済額（円）", false, "変更なし", value.payment));
    } else {
      row.append(createEventNumberField(prefix + "-amount", "繰上返済額（円）", true, "", value.amount));
    }
    row.append(createTextField(prefix + "-memo", "メモ", false, value.memo || ""),
      planButton("削除", () => {
        markDraft(card.closest("form"));
        row.remove();
        panel.querySelector("summary").textContent = label + "予定（" + list.childElementCount + "件）";
      }, "danger-button small-button"));
    list.append(row);
    panel.querySelector("summary").textContent = label + "予定（" + list.childElementCount + "件）";
  };
  values.forEach(addRow);
  panel.append(createTextElement("p", "list-memo", rates
    ? "返済額が空欄なら前月額を継続します。銀行独自の変更ルールは適用しません。"
    : "期間短縮型。毎月の返済日に通常返済の後で実行します。イベントとの重複にご注意ください。"),
    list, planButton(label + "を追加", () => {
      addRow({});
      markDraft(card.closest("form"));
    }));
  card.append(panel);
}

function collectLoanRows(key) {
  return Array.from(getElement("loan-" + key).querySelectorAll(".loan-rows > div"), row => {
    const read = suffix => row.querySelector('[id$="-' + suffix + '"]').value.trim();
    const values = { id: row.dataset.itemId, month: read("month"), memo: read("memo") };
    return key === "rateChanges" ? { ...values, rate: Number(read("rate")),
      payment: read("payment") === "" ? null : Number(read("payment")) } : { ...values, amount: Number(read("amount")) };
  }).sort((a, b) => a.month.localeCompare(b.month));
}

function saveProjectionInputs(data) {
  const { settings, mortgage } = data;
  readIncomeSchedules(data.income);
  const date = getInputValue("balance-date");
  if (date) {
    settings.baseDate = date;
    settings.baseYear = Number(date.slice(0, 4));
    settings.startYear = Math.max(settings.baseYear, settings.startYear);
    settings.endYear = Math.max(settings.startYear, settings.endYear);
    settings.remaining = readRemainingFields(date);
  } else {
    delete settings.baseDate;
    delete settings.remaining;
  }
  mortgage.expenseMode = getInputValue("loan-expense-mode");
  const linked = getInputValue("loan-linked-item");
  requireValid(mortgage.expenseMode !== "auto" || linked, "自動連動で置き換える明細を選択してください");
  mortgage.linkedItemId = linked.startsWith("item:") ? linked.slice(5) : "";
  mortgage.paymentDay = getInputNumber("loan-payment-day");
  mortgage.interestRounding = getInputValue("loan-interest-rounding");
  mortgage.rateChanges = collectLoanRows("rateChanges");
  mortgage.prepayments = collectLoanRows("prepayments");
  const memo = getElement("snapshot-memo");
  const latestMemo = data.balanceSnapshots.find(row => row.baseDate === date)?.memo ?? "";
  const edited = memo.value !== memo.dataset.original;
  if (date && edited && latestMemo !== memo.dataset.original && latestMemo !== memo.value) {
    requireValid(confirm("履歴のメモが変更されています。資産欄のメモで置き換えますか？"), "履歴のメモを確認してください");
  }
  recordAssetChange(data, lifePlanData, edited ? memo.value : latestMemo);
}

// 表示期間内の最終資産と、完済までの利息を区別する。
function payoffLabel(projection) {
  if (!lifePlanData.mortgage.currentBalance) return "完済済み";
  return projection.insufficient ? "返済額要確認" : projection.payoff || "計算期間外";
}

function appendLoanComparison(container, withExtra) {
  const data = lifePlanData;
  const loan = data.mortgage;
  const without = projectMortgage(data, { withoutPrepayments: true, extend: true });
  const person = data.family.find(item => item.relationship === "本人");
  const warnings = new Set(withExtra.warnings);
  if (without.insufficient && !withExtra.insufficient) warnings.add("繰上返済なしでは返済額が利息以下になる月があります。");
  for (const row of loan.prepayments) {
    const year = Number(row.month.slice(0, 4));
    if (data.events.some(event => isPendingEvent(event, year, data.settings.baseDate) && getEventYear(event, data) === year &&
        (row.amount === event.amount || /繰[り]?上/.test(event.name)))) {
      warnings.add(year + "年のイベントとの繰上返済の二重計上にご注意ください。");
    }
  }
  const first = data.settings.baseDate || (data.settings.baseYear - 1) + "-12-31";
  if ([...loan.prepayments, ...loan.rateChanges].some(row =>
    installmentDate(Number(row.month.slice(0, 4)), Number(row.month.slice(5)), loan.paymentDay) <= first)) {
    warnings.add("基準日以前の予定は対象外です。基準日時点の残高・金利・毎月返済額をご確認ください。");
  }
  if (loan.expenseMode === "manual") {
    container.append(createTextElement("p", "list-memo", "手動管理：完済後も毎月支出の入力額を使用。比較の最終資産には通常返済の差を反映しません。"));
  }
  for (const warning of warnings) container.append(createTextElement("p", "debt-notice", warning));
  if (warnings.size) {
    getElement("finance-form").querySelector(".loan-card").append(
      createTextElement("p", "debt-notice", "保存済みの返済予定：" + [...warnings].join(" ")));
  }
  if (loan.prepayments.length) {
    const scenarios = [without, withExtra];
    const age = projection => {
      if (!person || !projection.payoff) return "－";
      const year = Number(projection.payoff.slice(0, 4));
      const due = installmentDate(year, Number(projection.payoff.slice(5)), loan.paymentDay);
      return (calculateAgeInYear(person.birthDate, year) - Number(due.slice(5) < person.birthDate.slice(5))) + "歳";
    };
    showProvisionalNotice(container, lifePlanResults[0]);
    const box = createTextElement("div", "loan-comparison", "");
    for (const [label, fn] of [
      ["期間短縮型", p => p === without ? "繰上なし" : "繰上あり"],
      ["完済年月", payoffLabel], ["本人年齢", age],
      ["残り利息", p => p.payoff ? formatYen(p.totalInterest) : "－"],
      [data.settings.endYear + "年末資産", p => formatYen(calculateLifePlan(data, p.years).at(-1).endAssets)]
    ]) {
      box.append(createTextElement("span", "", label));
      for (const scenario of scenarios) box.append(createTextElement("strong", "", fn(scenario)));
    }
    const complete = without.payoff && withExtra.payoff;
    container.append(box, createTextElement("p", "list-meta", complete
      ? "利息軽減 " + formatYen(without.totalInterest - withExtra.totalInterest) + " ／ 短縮 " +
        (monthNumber(without.payoff) - monthNumber(withExtra.payoff)) + "か月"
      : "完済時期が未確定のため、利息軽減額と短縮期間は未算出です。"));
  }
  const panel = planDetails("月別の返済予定", "installments");
  const years = withExtra.years.filter(item => item.months.length);
  if (!years.length) return;
  const field = createSelectField("installment-year", "返済年",
    years.map(item => ({ value: String(item.year), label: item.year + "年" })), String(years[0].year));
  const scroll = createTextElement("div", "table-scroll", "");
  const table = document.createElement("table");
  scroll.append(table);
  const select = field.querySelector("select");
  const draw = () => {
    const selected = years.find(item => item.year === Number(select.value));
    table.replaceChildren();
    const heading = table.createTHead().insertRow();
    for (const label of ["返済日", "月初残高", "年利", "通常返済", "利息", "元金", "繰上返済", "月末残高"]) {
      heading.append(createTextElement("th", "", label));
    }
    const body = table.createTBody();
    for (const row of selected.months) {
      const tr = body.insertRow();
      for (const value of [row.date, row.opening, row.rate + "%", row.payment, row.interest, row.principal, row.prepayment, row.balance]) {
        tr.insertCell().textContent = typeof value === "number" ? formatYen(Math.round(value)) : value;
      }
    }
  };
  select.addEventListener("change", draw);
  draw();
  const method = loan.interestRounding === "floor" ? "毎月1円未満切り捨て" : "従来方式（端数を翌月に繰越）";
  panel.append(createTextElement("p", "list-memo",
    "利息：" + method + "。未確定の期間は登録した金利・返済額による試算です。"), field, scroll);
  container.append(panel);
}

function signedAmount(amount) {
  const direction = amount == null || !amount ? "" : amount > 0 ? "positive" : "negative";
  return createTextElement("span", "history-change " + direction,
    amount == null ? "—" : (amount > 0 ? "+" : "") + formatYen(amount));
}

function renderBalanceHistory() {
  const box = getElement("history-content");
  const rows = [...lifePlanData.balanceSnapshots].sort((a, b) => b.baseDate.localeCompare(a.baseDate));
  box.replaceChildren();
  const latest = rows[0];
  if (latest) {
    const summary = createTextElement("div", "history-summary", "");
    summary.append(createTextElement("strong", "", latest.baseDate), createTextElement("span", "", "総資産"),
      createTextElement("span", "", "純資産"), createTextElement("span", "", "最新実績"),
      createTextElement("strong", "", formatYen(latest.totalAssets)), createTextElement("strong", "", formatYen(latest.netAssets)));
    compareSnapshots(rows).forEach((other, index) => {
      const label = ["前回比", "前月比", "前年同月比", "前年末比"][index];
      summary.append(createTextElement("span", "", label),
        signedAmount(other && latest.totalAssets - other.totalAssets),
        signedAmount(other && latest.netAssets - other.netAssets));
    });
    box.append(summary);
    appendHistoryChart(box, rows);
  } else {
    box.append(createTextElement("p", "list-meta", "実績は未記録です。資産に基準日を設定して保存すると、ここに記録されます。"));
  }
  const editor = createTextElement("div", "", "");
  editor.id = "history-editor";
  // 空の編集枠も常設し、他フォーム保存後に未確定の履歴入力を復元できるようにする。
  const placeholder = document.createElement("form");
  placeholder.id = "snapshot-form";
  editor.append(placeholder);
  const edit = row => {
    if (!confirmEditSwitch("snapshot-form")) return;
    showSnapshotEditor(editor, row);
  };
  box.append(planButton("過去の履歴を追加", () => edit(null)), editor,
    createTextElement("p", "list-memo", "履歴の編集・削除は現在資産と予測に影響しません。同日の資産更新時には履歴が置き換わります。"));
  if (rows.length) {
    const labels = createTextElement("div", "snapshot-labels", "");
    for (const name of ["記録日", "総資産", "前回比", "純資産"]) labels.append(createTextElement("span", "", name));
    box.append(labels);
  }
  for (const [i, record] of rows.entries()) {
    const item = planDetails("", "");
    item.classList.add("snapshot-row");
    const heading = item.querySelector("summary");
    const date = createTextElement("time", "", record.baseDate.slice(0, 4));
    date.dateTime = record.baseDate;
    date.append(createTextElement("span", "", record.baseDate.slice(5).replace("-", "/")));
    heading.append(date, createTextElement("strong", "", formatYen(record.totalAssets)),
      signedAmount(rows[i + 1] && record.totalAssets - rows[i + 1].totalAssets),
      createTextElement("span", record.netAssets < 0 ? "loss" : "", formatYen(record.netAssets)));
    const details = createTextElement("dl", "snapshot-breakdown", "");
    const detail = (name, value) => details.append(createTextElement("dt", "", name),
      createTextElement("dd", "", value == null ? "内訳未確認" : formatYen(value)));
    for (const [name, total, items] of [["現金預金", record.cash, record.cashAccounts],
      ["投資資産", record.investments, record.investmentItems]]) {
      detail(name, total);
      for (const entry of items) detail("・" + entry.name + (entry.memo ? "（" + entry.memo + "）" : ""), entry.amount);
    }
    detail("その他資産", record.otherAssets);
    detail("住宅ローン残高", record.mortgageBalance);
    detail("その他負債", record.otherLiabilities);
    detail("負債合計", record.liabilities);
    const actions = createTextElement("div", "button-row", "");
    actions.append(planButton("履歴を編集", () => edit(record)), planButton("履歴を削除", () => {
      if (!confirm(record.baseDate + "の" + (i ? "" : "最新の") + "履歴だけを削除しますか？ 現在資産は変わりません。")) return;
      const editing = getElement("snapshot-form").dataset.record === record.id;
      if (editing && !confirmEditSwitch("snapshot-form")) return;
      saveChange("資産履歴の削除前", "履歴を削除しました", data => {
        data.balanceSnapshots = data.balanceSnapshots.filter(s => s.id !== record.id);
      }, { formId: editing ? "snapshot-form" : "" });
    }, "danger-button small-button"));
    item.append(details, createTextElement("p", "list-memo", "メモ：" + (record.memo || "－")), actions);
    box.append(item);
  }
}

function showSnapshotEditor(editor, row) {
  const form = document.createElement("form");
  form.id = "snapshot-form";
  form.dataset.record = row?.id || "";
  form.className = "snapshot-editor";
  const date = createDateField("history-date", "実績日", true, row?.baseDate);
  date.querySelector("input").max = row?.baseDate > getTodayDateString() ? row.baseDate : getTodayDateString();
  form.append(createTextElement("h3", "list-title", row ? "履歴だけを編集" : "過去の実績を追加"), date);
  for (const [id, label, items] of [["history-cash", "現金預金", row?.cashAccounts],
    ["history-investment", "投資資産", row?.investmentItems]]) {
    appendFinanceItemEditorSection(form, { title: label, listId: id, totalId: id + "-total",
      items: items ?? [createFinanceItem(createId(id), label, 0, "")], itemPrefix: id });
  }
  const unknown = row?.otherLiabilities === null;
  form.append(planGrid(createNumberField("history-other", "その他資産", row?.otherAssets, 1, 0),
    createNumberField("history-loan", "住宅ローン残高", row?.mortgageBalance, 1, 0),
    createEventNumberField("history-debt", "その他負債", !unknown,
      unknown ? "空欄は旧合計 " + formatYen(row.liabilities) : "", unknown ? null : row?.otherLiabilities ?? 0),
    createTextField("history-memo", "メモ", false, row?.memo)));
  const save = createTextElement("button", "primary-button", "履歴だけを保存");
  save.type = "submit";
  form.append(save, planButton("キャンセル", () => {
    const blank = document.createElement("form");
    blank.id = form.id;
    form.replaceWith(blank);
    updateDraftNotice();
  }));
  form.addEventListener("submit", event => {
    event.preventDefault();
    const baseDate = getInputValue("history-date");
    if (row && !confirm("この履歴だけを更新しますか？ 現在資産は変わりません。")) return;
    saveChange("資産履歴の変更前", "履歴だけを保存しました", data => {
      requireValid(baseDate === row?.baseDate || baseDate <= getTodayDateString(), "実績日は今日以前にしてください");
      const existing = data.balanceSnapshots.find(item => item.id === row?.id);
      requireValid(!row || existing?.updatedAt === row.updatedAt, "編集中の履歴が更新されました。履歴を開き直してください");
      writeSnapshot(data, { baseDate, cashAccounts: collectFinanceItems("history-cash", "cash"),
        investmentItems: collectFinanceItems("history-investment", "investment"),
        otherAssets: getInputNumber("history-other"), mortgageBalance: getInputNumber("history-loan"),
        otherLiabilities: optionalAmount("history-debt"), liabilities: row?.liabilities,
        memo: getInputValue("history-memo") }, row?.id);
    }, { formId: form.id });
  });
  editor.replaceChildren(form);
  updateFinanceItemTotals();
  form.scrollIntoView({ block: "nearest" });
}

// 実績だけを日付軸に描画。グラフ内の最寄りの記録と日付選択欄を同期する。
function appendHistoryChart(container, rows) {
  const series = [
    ["totalAssets", "総資産", "#006454"], ["cash", "現金預金", "#2368a4"],
    ["investments", "投資資産", "#ae5b0c"], ["mortgageBalance", "住宅ローン", "#994d79"],
    ["netAssets", "純資産", "#598327"]
  ];
  const chart = createTextElement("div", "history-chart", "");
  const period = createSelectField("history-period", "実績の表示期間",
    ["直近3か月", "直近6か月", "1年間", "3年間", "全期間"].map((label, index) =>
      ({ value: String([3, 6, 12, 36, 0][index]), label })), view.period);
  const filter = period.querySelector("select");
  const legend = createTextElement("div", "history-legend", "");
  const visible = new Set(series.map(([key]) => key).filter(key => !view.hiddenSeries.has(key)));
  for (const [key, label, color] of series) {
    const field = createCheckboxField("show-" + key, label, visible.has(key));
    const check = field.querySelector("input");
    check.style.accentColor = color;
    check.addEventListener("change", () => {
      if (!check.checked && visible.size === 1) check.checked = true;
      if (check.checked) visible.add(key);
      else visible.delete(key);
      view.hiddenSeries = new Set(series.map(([name]) => name).filter(name => !visible.has(name)));
      draw();
    });
    legend.append(field);
  }
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 360 186");
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", "実績日ごとの資産推移");
  const detail = createTextElement("div", "history-amounts", "");
  detail.setAttribute("aria-live", "polite");
  const dateField = createSelectField("history-point", "金額の確認日", [], "");
  const select = dateField.querySelector("select");
  function plot(tag, attrs, text = "") {
    const node = document.createElementNS(ns, tag);
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
    node.textContent = text;
    svg.append(node);
  }
  let points;
  function draw() {
    const cutoff = Number(filter.value);
    const latest = rows[0].baseDate;
    const firstMonth = monthNumber(latest) - cutoff;
    const start = installmentDate(Math.floor(firstMonth / 12), firstMonth % 12 + 1, Number(latest.slice(8)));
    const list = rows.filter(row => !cutoff || row.baseDate >= start).reverse();
    view.period = filter.value;
    const current = select.value || view.point;
    select.replaceChildren(...list.map(row => new Option(row.baseDate, row.baseDate)));
    select.value = list.some(row => row.baseDate === current) ? current : latest;
    view.point = select.value;
    const selected = list[select.selectedIndex];
    const times = list.map(row => Date.parse(row.baseDate));
    const span = times.at(-1) - times[0];
    points = times.map(time => span ? 56 + 296 * (time - times[0]) / span : 204);
    const shown = series.filter(([key]) => visible.has(key));
    let min = 0, max = 0;
    for (const row of list) for (const [key] of shown) {
      min = Math.min(min, row[key]);
      max = Math.max(max, row[key]);
    }
    if (max === min) max = 1;
    const y = value => 148 - 134 * (value - min) / (max - min);
    svg.replaceChildren();
    const ticks = [min, (max + min) / 2, max];
    if (min < 0 && max > 0) {
      if (y(0) > 30 && y(0) < 132) ticks[1] = 0;
      else plot("line", { x1: 56, x2: 352, y1: y(0), y2: y(0), stroke: "#829792" });
    }
    for (const value of ticks) {
      plot("line", { x1: 56, x2: 352, y1: y(value), y2: y(value), stroke: value ? "#dce6e3" : "#829792" });
      const unit = Math.max(max, -min) >= 100000000 ? 100000000 : Math.max(max, -min) >= 10000 ? 10000 : 1;
      const label = +(value / unit).toFixed(2) + (unit === 1 ? "円" : unit === 10000 ? "万" : "億");
      plot("text", { x: 51, y: y(value) + 4, "text-anchor": "end", "font-size": 11 }, label);
    }
    const x = points[select.selectedIndex];
    plot("line", { x1: x, x2: x, y1: 8, y2: 154, stroke: "#738e85", "stroke-dasharray": "3 3" });
    plot("text", { x: 56, y: 174 }, list[0].baseDate);
    if (span) plot("text", { x: 352, y: 174, "text-anchor": "end" }, latest);
    detail.replaceChildren();
    for (const [key, label, color] of shown) {
      const strong = key === "totalAssets";
      plot("polyline", { points: list.map((row, i) => points[i] + "," + y(row[key])).join(" "),
        fill: "none", stroke: color, "stroke-width": strong ? 3.5 : 1.7, "stroke-linejoin": "round" });
      plot("circle", { cx: x, cy: y(selected[key]), r: strong ? 5 : 3, fill: color });
      const amount = createTextElement("span", "", label + " " + formatYen(selected[key]));
      amount.style.color = color;
      detail.append(amount);
    }
  }
  svg.addEventListener("click", event => {
    const rect = svg.getBoundingClientRect();
    const x = (event.clientX - rect.left) * 360 / rect.width;
    select.selectedIndex = points.reduce((best, p, i) =>
      Math.abs(p - x) < Math.abs(points[best] - x) ? i : best, 0);
    draw();
  });
  select.addEventListener("change", draw);
  filter.addEventListener("change", draw);
  draw();
  chart.append(planGrid(period, dateField), legend, svg, detail);
  container.append(chart);
}

// タブ切替では各フォームを作り直さない。選択中の年・名義はこの画面内でだけ保持する。
const view = {
  tab: "life-plan-section", mode: "annual-view", year: null, member: 0,
  period: "0", point: "", hiddenSeries: new Set()
};
const yearsPerPage = 5;

function selectPanel(group, id) {
  for (const button of document.querySelectorAll(group + " button")) {
    const panel = button.getAttribute("aria-controls");
    button.setAttribute("aria-pressed", String(panel === id));
    getElement(panel).hidden = panel !== id;
  }
}

function refreshScreens() {
  document.querySelector(".main-tabs").hidden = false;
  getElement("more-heading").hidden = false;
  selectPanel(".main-tabs", view.tab);
  selectPanel(".mode-control", view.mode);
  renderAnnualView();
}

function setupNavigation() {
  const sheet = getElement("year-sheet");
  const wide = window.matchMedia("(min-width: 1000px)");
  for (const button of document.querySelectorAll(".main-tabs button, .mode-control button")) {
    const isTab = Boolean(button.closest(".main-tabs"));
    button.addEventListener("click", () => {
      const id = button.getAttribute("aria-controls");
      if (isTab) view.tab = id;
      else view.mode = id;
      selectPanel(isTab ? ".main-tabs" : ".mode-control", id);
      if (isTab) window.scrollTo(0, 0);
    });
  }

  const shift = index => {
    const row = lifePlanResults[index * yearsPerPage];
    if (row) {
      view.year = row.year;
      renderAnnualView();
    }
  };
  const periods = getElement("year-period");
  periods.onchange = () => shift(periods.selectedIndex);
  getElement("period-prev").onclick = () => shift(periods.selectedIndex - 1);
  getElement("period-next").onclick = () => shift(periods.selectedIndex + 1);
  sheet.addEventListener("click", event => {
    if (event.target === sheet && event.clientY < sheet.getBoundingClientRect().top) sheet.close();
  });
  sheet.addEventListener("close", () => {
    document.body.classList.remove("sheet-open");
    if (!wide.matches && sheet.returnPoint) {
      sheet.returnPoint.button.focus({ preventScroll: true });
      window.scrollTo(0, sheet.returnPoint.scroll);
    }
    sheet.returnPoint = null;
  });
  wide.addEventListener("change", () => {
    sheet.close();
    if (lifePlanData) renderAnnualView();
  });
}

// 万円単位。1万円未満は有効桁を残し、小さな赤字も0に丸めない。
function formatMan(yen, signed = false) {
  const value = Math.abs(yen);
  const digits = value < 10000 ? 4 : 1;
  const sign = yen < 0 ? "−" : signed && yen > 0 ? "+" : "";
  return sign + (value / 10000).toLocaleString("ja-JP", { maximumFractionDigits: digits });
}

function partialYearNote(row) {
  if (!row.remaining) return "";
  const { baseDate, baseYear } = lifePlanData.settings;
  const prefix = "基準日以降の残り収支：" + baseDate + " 終了時点";
  if (baseDate.endsWith("-12-31")) return prefix + "（年内の残り期間なし）";
  const next = new Date(baseDate);
  next.setUTCDate(next.getUTCDate() + 1);
  return prefix + " ／ " + next.toISOString().slice(0, 10) + "〜" + baseYear + "-12-31" +
    (row.remaining.approximate ? "（概算含む）" : "");
}

// 年間登録額は参考表示だけ。残り収支や翌年の開始残高には渡さない。
function annualPlanPanel(row) {
  const plan = row.annualPlan;
  const panel = planDetails("年間計画（参考）", "annual-plan");
  panel.append(createTextElement("p", "list-memo", row.year + "年1月1日〜12月31日。受取済み・支払済みを含む登録額です。実績ではなく、現在資産に加算しません。"));
  const income = lifePlanData.income;
  panel.append(amountRow("年間給与", income.salary ?? 0), amountRow("年間賞与", income.bonus ?? 0),
    amountRow("年間手当", income.allowance ?? 0), amountRow("年間その他収入", income.otherIncome ?? 0),
    amountRow("年間収入合計", plan.income, true), amountRow("年間通常支出", plan.regular),
    amountRow("年間イベント支出", plan.eventExpenses));
  for (const event of plan.events) {
    const status = eventStatus(event, row.year, lifePlanData.settings.baseDate);
    panel.append(amountRow("・" + event.name + "（" + status + "）", event.amount));
  }
  panel.append(amountRow("年間繰上返済", plan.prepayment), amountRow("年間支出合計", plan.total, true),
    amountRow("年間収支", plan.balance, true));
  if (plan.elapsed) panel.append(createTextElement("p", "list-memo",
    "通常返済は基準日までの" + plan.elapsed + "回を登録月額で概算し、以降は返済表を使用。繰上返済は登録額です。"));
  return panel;
}

function appendRemainingDetails(sheet, row) {
  const flow = row.remaining;
  const title = "年末までの見込み" + (row.provisional ? "（暫定）" : "");
  sheet.append(createTextElement("h4", "forecast-heading", title),
    createTextElement("p", "annual-note", partialYearNote(row)),
    amountRow("年末資産見込み", row.endAssets, true), amountRow("年末純資産見込み", row.estimatedNetAssets),
    amountRow("基準日時点の資産", row.startAssets), amountRow("残り収支", row.annualBalance, true),
    amountRow("残り収入", row.annualIncome, true));
  const field = key => {
    const line = amountRow(remainderLabels[key], flow.amounts[key]);
    line.firstChild.append(createTextElement("small", "remaining-source", flow.sources[key]));
    return line;
  };
  for (const key of ["salary", "bonus", "allowance", "otherIncome"]) sheet.append(field(key));
  sheet.append(amountRow("残り支出", row.totalExpenses, true), field("monthly"), field("annual"));
  if (lifePlanData.mortgage.expenseMode === "auto") {
    sheet.append(amountRow("住宅ローン通常返済（自動）", row.mortgageAnnualPayment));
  }
  sheet.append(amountRow("残り通常支出 小計", row.regularExpenses),
    amountRow("残りイベント支出", row.eventExpenseTotal));
  for (const event of row.events) sheet.append(amountRow("・" + event.name, event.amount));
  sheet.append(amountRow("残り繰上返済", row.mortgagePrepayment),
    reviewList(flow.checks), annualPlanPanel(row));
}

function renderAnnualView() {
  if (!lifePlanResults.length) return;
  const selected = lifePlanResults.findIndex(r => r.year === view.year);
  const start = Math.floor(Math.max(selected, 0) / yearsPerPage) * yearsPerPage;
  const rows = lifePlanResults.slice(start, start + yearsPerPage);
  if (selected < 0) view.year = rows[0].year;
  const periods = getElement("year-period");
  periods.replaceChildren();
  for (let i = 0; i < lifePlanResults.length; i += yearsPerPage) {
    const first = lifePlanResults[i].year;
    const last = lifePlanResults[Math.min(i + yearsPerPage, lifePlanResults.length) - 1].year;
    periods.add(new Option(first === last ? first + "年" : first + "〜" + last + "年", String(first)));
  }
  periods.value = String(rows[0].year);
  getElement("period-prev").disabled = !start;
  getElement("period-next").disabled = start + yearsPerPage >= lifePlanResults.length;

  const list = getElement("annual-list");
  const note = partialYearNote(rows[0]);
  list.replaceChildren();
  showProvisionalNotice(list, rows[0]);
  if (note) list.append(createTextElement("p", "annual-note", note));
  const heading = createTextElement("div", "annual-grid year-heading", "");
  for (const name of ["年", note ? "収支" : "年間収支", "年末資産", "純資産"]) heading.append(createTextElement("span", "", name));
  list.append(createTextElement("p", "annual-unit", "単位　万円"), heading);
  for (const row of rows) {
    const button = planButton("", () => openYear(row, button), "annual-grid year-line");
    button.dataset.year = row.year;
    button.setAttribute("aria-controls", "year-sheet");
    const label = createTextElement("strong", "", row.year);
    if (row.remaining) label.append(createTextElement("small", "period-label", "残り"));
    button.append(label);
    for (const [index, amount] of [row.annualBalance, row.endAssets, row.estimatedNetAssets].entries()) {
      const cell = createTextElement("span", amount < 0 ? "loss" : index ? "" : "gain", formatMan(amount, !index));
      cell.title = formatYen(amount);
      button.append(cell);
    }
    if (row.events.length) {
      const multiple = row.events.length > 1;
      const line = createTextElement("span", "year-events", "");
      line.append(createTextElement("span", "", row.events[0].name),
        createTextElement("span", "", (multiple ? "ほか" + (row.events.length - 1) + "件　合計 " : "") +
          formatMan(row.eventExpenseTotal) + "万円"));
      button.append(line);
    }
    list.append(button);
  }
  renderForecastPlot(rows);
  markSelectedYear();
  if (window.matchMedia("(min-width: 1000px)").matches) openYear(lifePlanResults[Math.max(0, selected)]);
}

function markSelectedYear() {
  for (const node of document.querySelectorAll("#annual-view [data-year]")) {
    node.setAttribute("aria-pressed", String(Number(node.dataset.year) === view.year));
  }
}

// SVGの金額軸は表示期間の実値に合わせる。操作対象とラベルは同じ座標のHTMLボタン。
function renderForecastPlot(rows) {
  const plot = getElement("forecast-plot");
  plot.parentElement.querySelector("h3").textContent = "年末資産の見込み" + (rows[0]?.provisional ? "（暫定）" : "");
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 100 100");
  svg.setAttribute("preserveAspectRatio", "none");
  svg.setAttribute("aria-hidden", "true");
  const values = rows.map(row => row.endAssets);
  const low = Math.min(...values), high = Math.max(...values);
  const points = rows.map(({ endAssets }, i) => ({
    x: 100 * (i + 0.5) / rows.length, y: high === low ? 55 : 87 - 55 * (endAssets - low) / (high - low)
  }));
  if (points.length > 1) {
    const line = document.createElementNS(ns, "polyline");
    line.setAttribute("points", points.map(p => p.x + "," + p.y).join(" "));
    line.setAttribute("vector-effect", "non-scaling-stroke");
    svg.append(line);
  }
  plot.replaceChildren(svg);
  plot.style.setProperty("--count", rows.length);
  rows.forEach((row, index) => {
    const point = planButton("", () => openYear(row, point), "year-point");
    point.setAttribute("aria-label", row.year + "年末資産 " + formatYen(row.endAssets) + "の内訳");
    point.setAttribute("aria-controls", "year-sheet");
    point.dataset.year = row.year;
    point.style.setProperty("--position", points[index].y + "%");
    const amount = formatMan(row.endAssets);
    point.append(createTextElement("strong", amount.length > 7 ? "long-value" : "", amount),
      createTextElement("span", "", row.year + "年"));
    plot.append(point);
  });
}

function amountRow(label, value, emphasis = false) {
  const line = createTextElement("div", "amount-row" + (emphasis ? " emphasis" : ""), "");
  line.append(createTextElement("span", "", label),
    createTextElement("strong", value < 0 ? "loss" : "", typeof value === "number" ? formatYen(value) : value));
  return line;
}

function openYear(row, button) {
  const sheet = getElement("year-sheet");
  const desktop = window.matchMedia("(min-width: 1000px)").matches;
  view.year = row.year;
  markSelectedYear();
  const header = createTextElement("div", "sheet-top", "");
  const title = createTextElement("h3", "", row.year + "年の内訳");
  title.id = "sheet-year";
  header.append(title);
  if (!desktop) header.append(planButton("閉じる", () => sheet.close(), "sheet-close"));
  sheet.replaceChildren(header);
  if (row.remaining) {
    appendRemainingDetails(sheet, row);
  } else {
    showProvisionalNotice(sheet, row);
    sheet.append(amountRow("年末資産", row.endAssets, true), amountRow("純資産", row.estimatedNetAssets),
      amountRow("年初資産", row.startAssets), amountRow("年間収支", row.annualBalance, true),
      amountRow("収入", row.annualIncome), amountRow("通常支出", row.regularExpenses),
      amountRow("イベント支出", row.eventExpenseTotal));
    for (const event of row.events) sheet.append(amountRow("・" + event.name, event.amount));
    sheet.append(amountRow("繰上返済", row.mortgagePrepayment));
  }
  sheet.append(amountRow("住宅ローン年末残高", row.mortgageEndBalance));
  if (row.familyAges.length) sheet.append(createTextElement("h4", "", "家族の年齢"));
  for (const person of row.familyAges) sheet.append(amountRow(person.name, person.age == null ? "—" : person.age + "歳"));
  if (desktop) {
    // PCではモーダルにせず、初期表示や再描画でフォーカスを奪わない。
    sheet.open = true;
  } else {
    sheet.returnPoint = { button, scroll: window.scrollY };
    sheet.showModal();
    document.body.classList.add("sheet-open");
  }
  sheet.scrollTop = 0;
}

// 内訳バーだけを整数パーセントに丸め、余った分を端数の大きい項目に配分する。
function compositionPercentages(amounts, total) {
  if (!total) return [];
  const raw = amounts.map(value => value / total * 100);
  const result = raw.map(Math.floor);
  const order = raw.map((value, i) => ({ i, fraction: value - result[i] }))
    .sort((a, b) => b.fraction - a.fraction);
  const remainder = 100 - result.reduce((sum, value) => sum + value, 0);
  for (const entry of order.slice(0, remainder)) result[entry.i]++;
  return result;
}

function renderAssetComposition(data) {
  const box = getElement("asset-summary");
  const total = calculateTotalAssets(data);
  const values = [calculateCashTotal(data), calculateInvestmentTotal(data), toNumber(data.assets.otherAssets)];
  const percentages = compositionPercentages(values, total);
  const bar = createTextElement("div", "allocation-bar", "");
  const labels = createTextElement("div", "allocation-key", "");
  percentages.forEach((pct, i) => {
    const segment = createTextElement("span", "", "");
    segment.style.width = pct + "%";
    bar.append(segment);
    labels.append(createTextElement("span", "", ["現預金", "投資", "その他"][i] + " " + pct + "%"));
  });
  const date = data.settings.baseDate || data.settings.baseYear + "年初";
  const head = createTextElement("div", "asset-heading", "");
  head.append(createTextElement("strong", "", "総資産"), createTextElement("span", "", "基準日 " + date));
  box.replaceChildren(head, createTextElement("strong", "asset-total", formatYen(total)));
  if (total) box.append(bar, labels);
  else box.append(createTextElement("p", "list-meta", "内訳なし"));
  box.append(amountRow("純資産", calculateNetAssets(data)),
    amountRow(hasValue(data.assets.otherLiabilities) ? "負債合計" : "旧負債（要確認）", calculateLiabilities(data)),
    createTextElement("p", "list-memo", "保険返戻金・NISA管理額は総資産外です。"));
}

// 入力DOMは移動するだけ。内訳を閉じた後も同じフォームとして検証・保存する。
function groupFinanceInputs(form, actions) {
  const groups = [
    ["cash", "現金・預金"], ["investments", "投資資産"], ["other", "その他資産"],
    ["income", "年間収入"], ["monthly", "毎月の支出"], ["annual", "毎年の支出"], ["loan", "住宅ローン"]
  ];
  const cards = Array.from(form.querySelectorAll(":scope > .finance-settings-card"));
  cards.forEach((card, index) => {
    const [key, label] = groups[index];
    const details = planDetails("", "finance-group-" + key);
    details.className = "finance-group";
    details.setAttribute("name", "household");
    const title = details.querySelector("summary");
    title.append(createTextElement("span", "", label), createTextElement("strong", "", ""));
    title.addEventListener("click", () => {
      if (!details.open) for (const other of form.querySelectorAll(".finance-group[open]")) other.open = false;
    });
    card.before(details);
    details.append(card);
  });
  const state = createTextElement("span", "", "保存済み");
  state.id = "finance-status";
  state.setAttribute("role", "status");
  const error = createTextElement("p", "", "");
  error.id = "finance-error";
  error.setAttribute("role", "alert");
  const cancel = planButton("キャンセル", () => {
    if (!confirmEditSwitch(form.id)) return;
    renderFinanceForm();
    updateDraftNotice();
    showMessage("家計入力の変更を取り消しました", "success");
  });
  actions.className = "finance-actions";
  actions.prepend(error, state, cancel);
  form.addEventListener("invalid", event => {
    const field = event.target;
    for (let node = field.parentElement; node && node !== form; node = node.parentElement) {
      if (node.tagName === "DETAILS") node.open = true;
    }
    error.textContent = field.validationMessage;
  }, true);
}

function updateFinanceHeadings(cash, investments, monthly, annual) {
  const form = getElement("finance-form");
  if (!form) return;
  const assets = { cash, investments, otherAssets: getInputNumber("finance-assets-other-assets") };
  const income = {
    salary: getInputNumber("finance-income-salary"), bonus: getInputNumber("finance-income-bonus"),
    allowance: getInputNumber("finance-income-allowance"), otherIncome: getInputNumber("finance-income-other-income")
  };
  const totals = { cash, investments, other: assets.otherAssets, income: calculateAnnualIncome({ income }),
    monthly, annual, loan: getInputNumber("mortgage-current-balance") };
  for (const [key, amount] of Object.entries(totals)) {
    const summary = getElement("finance-group-" + key).querySelector("summary");
    summary.querySelector("strong").textContent = formatYen(amount);
    if (key === "monthly") summary.querySelector("span").textContent =
      getInputValue("loan-expense-mode") === "auto" ? "毎月の支出（返済別）" : "毎月の支出";
  }
  const status = getElement("finance-status");
  status.textContent = form.dataset.unsaved ? "未保存 · 総資産 " + formatYen(calculateTotalAssets({ assets })) : "保存済み";
}

// number入力でブラウザが全角文字を破棄する前に正規化する。金利の小数点も保持する。
function handleWideNumber(event) {
  const input = event.target;
  if (input.type !== "number" || !event.cancelable) return;
  const text = event.clipboardData?.getData("text/plain") || event.data || "";
  if (!/[０-９．，]/.test(text)) return;
  const normalized = text.normalize("NFKC");
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(normalized)) return;
  event.preventDefault();
  const digits = normalized.replaceAll(",", "");
  input.value = event.type === "paste" || digits.length > 1 || input.value === "0" ? digits : input.value + digits;
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

function nisaProgress(label, used, left, limit) {
  const group = createTextElement("div", "nisa-progress", "");
  const bar = document.createElement("progress");
  bar.setAttribute("aria-label", label + "利用額");
  bar.max = limit;
  bar.value = used;
  group.append(amountRow(label, "残り " + formatYen(left)), bar,
    createTextElement("span", "", "利用 " + formatYen(used) + " / " + formatYen(limit)));
  return group;
}

function updateNisaEditorTitle(form) {
  const member = getNisaMemberById(form.dataset.memberId);
  const year = form.querySelector("input").value;
  form.querySelector(".nisa-editor-name").textContent = getNisaMemberDisplayName(member) + " ・ " + (year ? year + "年" : "年を入力");
}

function addNisaRecordDetail(list, member, row) {
  const details = planDetails(row.year + "年　買付 " + formatYen(row.purchaseTotal));
  details.classList.add("nisa-year");
  details.append(amountRow("つみたて買付", row.tsumitatePurchaseAmount), amountRow("成長買付", row.growthPurchaseAmount),
    amountRow("つみたて売却簿価", row.tsumitateSoldBookValue), amountRow("成長売却簿価", row.growthSoldBookValue),
    amountRow("年末総簿価", row.endTotalBookValue), amountRow("年間残り", row.annualTotalRemaining),
    amountRow("翌年総枠残り", row.nextYearLifetimeTotalRemaining), amountRow("翌年成長枠残り", row.nextYearLifetimeGrowthRemaining));
  if (row.memo) details.append(createTextElement("p", "list-memo", row.memo));
  const buttons = createTextElement("div", "nisa-record-actions", "");
  buttons.append(planButton("編集", () => startEditNisaRecord(member.id, row.id)),
    planButton("削除", () => handleDeleteNisaRecord(member.id, row.id), "danger-button"));
  details.append(buttons);
  list.append(details);
}

function setupNisaSwitch(container, members) {
  const controls = createTextElement("div", "member-control", "");
  controls.setAttribute("role", "group");
  controls.setAttribute("aria-label", "NISA名義");
  members.forEach((member, index) => {
    const name = getNisaMemberDisplayName(member);
    const role = index ? "配偶者" : "本人";
    const button = planButton(name === role ? role : role + " ・ " + name, () => {
      view.member = index;
      selectPanel(".member-control", button.getAttribute("aria-controls"));
    });
    button.setAttribute("aria-controls", "nisa-member-card-" + member.id);
    controls.append(button);
  });
  container.prepend(controls);
  selectPanel(".member-control", "nisa-member-card-" + members[view.member].id);
}
