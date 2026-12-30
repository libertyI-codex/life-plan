// Node.js標準機能だけを使用。localStorageと画面はテストごとにメモリ内に作ります。
const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");
const path = require("node:path");
const scripts = ["data.js", "projection.js", "planning-ui.js", "app.js"].map(file => new vm.Script(
  fs.readFileSync(path.join(__dirname, "..", file), "utf8"), { filename: file }));
const KEY = "lifePlanLocal.data.v1";
const HISTORY = "lifePlanLocal.backups.v1";

function app(store = new Map()) {
  const context = vm.createContext({
    document: { addEventListener() {}, querySelectorAll: () => [] },
    confirm: () => true,
    localStorage: {
      getItem: key => store.get(key) ?? null,
      setItem: (key, text) => store.set(key, text),
      removeItem: key => store.delete(key)
    }
  });
  for (const script of scripts) script.runInContext(context);
  const run = source => vm.runInContext(source, context);
  run(`
    let notice = "";
    showMessage = message => { notice = message; };
    renderAll = results => { lifePlanResults = results; };
    restoreDrafts = () => {};
    lifePlanData = loadData();
  `);
  return { ...context, run, store, data: () => run("lifePlanData"), notice: () => run("notice") };
}

function example() {
  return {
    settings: { startYear: 2026, endYear: 2056 },
    family: [{ id: "a", name: "テスト", relationship: "本人", birthDate: "1992-01-01" }],
    events: [{ id: "b", name: "行事", scheduledYear: 2026, amount: 300000 }],
    assets: { cash: 3000000, investments: 1500000, otherAssets: 200000, insurance: 1000000, liabilities: 0 },
    income: { salary: 5000000 },
    expenses: { livingMonthly: 220000, insuranceMonthly: 30000, annualItems: [{ id: "tax", name: "税", amount: 200000 }] }
  };
}
const seeded = () => new Map([[KEY, JSON.stringify(example())]]);
const salary = (a, amount) => a.saveChange("収入", "完了", d => { d.income.salary = amount; });
const nisa = (id, year, buy, sold) => ({
  id, year, growthPurchaseAmount: buy, growthSoldBookValue: sold, tsumitatePurchaseAmount: 0, tsumitateSoldBookValue: 0
});

test("旧JSON補完・繰り返し・JSON往復・明細と保険料・初年度回帰", () => {
  const a = app(seeded());
  const d = a.data();
  const text = JSON.stringify(d);
  assert.equal(JSON.stringify(a.ensureDataShape(d)), text);
  assert.equal(JSON.stringify(a.preparePlan(JSON.parse(text)).data), text);
  assert.equal(a.calculateTotalAssets(d), 4700000);
  assert.equal(a.calculateNetAssets(d), 4700000);
  const rows = a.calculateLifePlan(d);
  assert.equal(rows.length, 31);
  assert.equal(rows[0].regularExpenses, 3200000);
  assert.equal(rows[0].annualBalance, 1500000);
  assert.equal(rows[0].endAssets, 6200000);
  assert.equal(rows[1].startAssets, 6200000);
  d.dollarInsurance.targetFamilyMemberId = "a";
  d.dollarInsurance.schedule = a.parseDollarInsuranceScheduleText("1,34,1000,2000,500,,0,");
  d.nisaManagement.members[0].records.push(nisa("1", 2024, 2400000, 0));
  for (const [i, row] of a.preparePlan(d).results.entries()) {
    assert.equal(row.endAssets, rows[i].endAssets);
    assert.equal(row.estimatedNetAssets, rows[i].estimatedNetAssets);
  }
});

test("0円と意図した空配列・NISA未選択を保持", () => {
  const a = app();
  const d = a.data();
  d.assets.cashAccounts = d.assets.investmentItems = [];
  d.expenses.monthlyItems = d.expenses.annualItems = [];
  d.mortgage.currentBalance = d.mortgage.monthlyPayment = d.mortgage.annualInterestRate = 0;
  assert.throws(() => a.preparePlan(d), /負債合計/);
  d.assets.liabilities = 0;
  d.assets.otherAssets = 0;
  d.nisaManagement.members[0].familyMemberId = "";
  const result = a.preparePlan(d).data;
  assert.equal(a.calculateTotalAssets(result), 0);
  assert.equal(a.calculateAnnualRegularExpenses(result), 0);
  assert.equal(result.expenses.monthlyItems.length, 0);
  assert.equal(result.nisaManagement.members[0].familyMemberId, "");
  assert.equal(result.mortgage.currentBalance, 0);
});

test("不正形式、ID、日付、数値、期間、参照、NISAの矛盾は確認前に拒否", () => {
  const a = app(seeded());
  const before = a.store.get(KEY);
  a.run("confirm = () => { throw Error('unexpected'); }");
  const invalid = [
    d => d.events.push(null), d => d.family.push(null), d => d.assets = [],
    d => d.assets = {}, d => d.income = {}, d => d.expenses = {},
    d => d.family[0].birthDate = "0000-01-01",
    d => d.assets.cashAccounts.push(null), d => d.income.salary = Infinity,
    d => d.expenses.monthlyItems[0].amount = NaN, d => d.events[0].amount = -1,
    d => d.assets.investmentItems[0].amount = "500円",
    d => d.family[0].birthDate = "2025-02-29", d => d.settings.startYear = 2026.5,
    d => d.settings.endYear = 2106, d => d.settings.baseYear = 2030,
    d => d.family.push(d.family[0]), d => d.events.push(d.events[0]),
    d => d.nisaManagement.members[0].records.push(nisa("r1", 2025, 0, 1)),
    d => d.nisaManagement.members[0].records.push(nisa("r1", 2025, 1, 0), nisa("r2", 2025, 1, 0)),
    d => d.nisaManagement.members[0].records.push(nisa("r1", 2025, -1, 0)),
    d => d.nisaManagement.members[0].familyMemberId = "missing",
    d => d.dollarInsurance.targetFamilyMemberId = "missing",
    d => d.events[0].targetFamilyId = "missing", d => d.dollarInsurance.schedule = [null]
  ];
  for (const change of invalid) {
    const d = structuredClone(a.data());
    change(d);
    assert.throws(() => a.preparePlan(d), String(change));
    assert.equal(a.replacePlan(d, "取込", "完了"), false);
    assert.doesNotMatch(a.notice(), /unexpected/);
    assert.equal(a.store.get(KEY), before);
    assert.equal(a.store.has(HISTORY), false);
  }
  assert.throws(() => a.parsePlanJson("{"));
  assert.throws(() => a.parsePlanJson('{"x":1e999}'));
});

test("移行前の原文保持、重複防止、上限10件、復元と初期化の前の退避", () => {
  const a = app(seeded());
  assert.equal(a.store.has(HISTORY), false);
  assert.ok(salary(a, 6000000));
  const history = () => JSON.parse(a.store.get(HISTORY));
  assert.deepEqual(history()[0].data, example());
  assert.match(history()[0].reason, /移行/);
  assert.ok(salary(a, 6000000));
  assert.equal(history().length, 1);
  for (let i = 1; i <= 12; i++) assert.ok(salary(a, 6000000 + i));
  assert.equal(history().length, 10);
  const old = history()[9].data;
  assert.ok(a.replacePlan(old, "復元", "完了"));
  assert.equal(a.data().income.salary, old.income.salary);
  assert.equal(history()[0].data.income.salary, 6000012);
  a.resetData();
  assert.equal(history()[0].data.income.salary, old.income.salary);
  assert.equal(history().length, 10);
});

test("破損原文を維持・保存停止・正常履歴から復旧", () => {
  const store = seeded();
  salary(app(store), 5000001);
  const backup = store.get(HISTORY);
  store.set(KEY, "{bad");
  const a = app(store);
  assert.equal(a.data(), null);
  assert.equal(a.backupText(), "{bad");
  assert.equal(a.saveData(), false);
  a.resetData();
  assert.equal(store.get(KEY), "{bad");
  assert.ok(a.replacePlan(JSON.parse(backup)[0].data, "復元", "完了"));
  assert.equal(a.data().income.salary, 5000000);
  assert.equal(store.get(HISTORY), backup);
});

test("権限拒否、履歴容量不足、本体容量不足、破損履歴で確定データを守る", () => {
  for (const key of [KEY, HISTORY, "permission", "history"]) {
    const a = app(seeded());
    const original = a.store.get(KEY);
    if (key === "history") a.store.set(HISTORY, "{");
    const write = a.localStorage.setItem;
    a.localStorage.setItem = (k, v) => {
      if (key === "permission") throw new DOMException("denied", "SecurityError");
      if (k === key) throw new DOMException("full", "QuotaExceededError");
      write(k, v);
    };
    assert.equal(salary(a, 9000000), false);
    assert.equal(a.store.get(KEY), original);
    assert.equal(a.data().income.salary, 5000000);
    assert.match(a.notice(), /中止/);
    if (key === "history") assert.equal(a.store.get(HISTORY), "{");
  }
});

test("キャンセル・再描画失敗時に原状復帰", () => {
  const a = app(seeded());
  const original = a.store.get(KEY);
  a.run("confirm = () => false");
  assert.equal(a.replacePlan(a.getInitialDataCopy(), "取込", "完了"), false);
  assert.equal(a.store.has(HISTORY), false);
  a.run("confirm = () => true; renderAll = () => { if (applyingSave) throw Error('表示失敗'); }");
  assert.equal(a.replacePlan(a.getInitialDataCopy(), "取込", "完了"), false);
  assert.equal(a.store.get(KEY), original);
  assert.equal(a.data().income.salary, 5000000);
});

test("別タブによる更新・削除を検出", () => {
  const store = seeded();
  const a = app(store), b = app(store);
  assert.ok(salary(a, 7000000));
  assert.equal(salary(b, 8000000), false);
  assert.match(b.notice(), /別のタブ/);
  assert.equal(JSON.parse(store.get(KEY)).income.salary, 7000000);
  store.delete(KEY);
  assert.equal(salary(a, 8000000), false);
  assert.equal(store.has(KEY), false);
});

test("旧負債の維持と内訳確定後の純資産・将来資産", () => {
  const d = example();
  d.assets.liabilities = 2300000;
  d.mortgage = { currentBalance: 2000000, monthlyPayment: 80000, annualInterestRate: 0 };
  const a = app(new Map([[KEY, JSON.stringify(d)]]));
  assert.ok(a.saveData());
  assert.equal(a.data().assets.liabilities, 2300000);
  assert.equal(a.data().assets.otherLiabilities, undefined);
  assert.equal(a.calculateNetAssets(a.data()), 2400000);
  assert.equal(a.calculateLifePlan(a.data())[0].estimatedNetAssets, 6200000 - 1040000);
  assert.ok(a.saveChange("確認", "完了", data => data.assets.otherLiabilities = 300000));
  const b = app(a.store);
  assert.ok(b.replacePlan(JSON.parse(b.backupText()), "取込", "完了"));
  assert.equal(b.data().assets.liabilities, 2300000);
  assert.equal(b.calculateNetAssets(b.data()), 2400000);
  const years = b.calculateLifePlan(b.data());
  assert.equal(years[0].estimatedNetAssets, 6200000 - 1040000 - 300000);
  assert.equal(years[4].estimatedNetAssets, years[4].endAssets - 300000);
});

test("住宅ローン残高推移と小数金利の回帰", () => {
  const a = app();
  const schedule = a.calculateMortgageSchedule(a.data());
  assert.equal(schedule[0].mortgageEndBalance, 24279302);
  assert.equal(schedule[0].mortgageAnnualInterest, 239302);
  assert.equal(schedule[30].mortgageEndBalance, 0);
});

test("返戻率を0で保持していた旧版では原文の空欄と明示値を区別", () => {
  const a = app();
  const d = a.data();
  d.dollarInsurance.scheduleText = "1,34,100,500,90,,0,\n2,35,200,500,150,0,0,";
  d.dollarInsurance.schedule = a.parseDollarInsuranceScheduleText(d.dollarInsurance.scheduleText);
  d.dollarInsurance.schedule[0].returnRate = 0;
  const { schedule } = a.preparePlan(d).data.dollarInsurance;
  assert.equal(schedule[0].returnRate, null);
  assert.equal(schedule[1].returnRate, 0);
  assert.equal(a.getDollarInsuranceDisplayReturnRate(schedule[0]), 90);
});

test("JSONで初期化されないことと読み込み権限エラーでの保存停止", () => {
  const a = app();
  a.localStorage.getItem = () => { throw new DOMException("denied", "SecurityError"); };
  assert.equal(a.loadData(), null);
  assert.equal(a.saveData(), false);
  assert.equal(a.replacePlan(example(), "取込", "完了"), false);
  assert.equal(a.store.has(KEY), false);
});

test("NISAの過去年削除で負の簿価になる場合は中止、他方の枠は独立", () => {
  const a = app();
  const [m, spouse] = a.data().nisaManagement.members;
  m.records = [nisa("r1", 2024, 2400000, 0), nisa("r2", 2025, 0, 1000000)];
  spouse.records = [nisa("r3", 2024, 2400000, 0)];
  a.handleDeleteNisaRecord(m.id, "r1");
  assert.match(a.notice(), /2025年.*売却簿価/);
  assert.equal(a.data().nisaManagement.members[0].records.length, 2);
  assert.equal(a.store.has(KEY), false);
  a.handleDeleteNisaRecord(spouse.id, "r3");
  assert.equal(a.data().nisaManagement.members[1].records.length, 0);
  const row = a.calculateNisaMemberSchedule(a.data().nisaManagement.members[0].records)[1];
  assert.equal(row.nextYearRestorationAmount, 1000000);
  assert.equal(row.annualTotalRemaining, 3600000);
  assert.equal(row.nextYearLifetimeGrowthRemaining, 10600000);
});

test("家族削除時にイベント・NISA・保険を確認", () => {
  const a = app();
  a.data().dollarInsurance.targetFamilyMemberId = "family_4";
  for (const [id, label] of [["family_1", /NISA/], ["family_3", /イベント/], ["family_4", /保険/]]) {
    a.handleDeleteFamily(id);
    assert.match(a.notice(), label);
    assert.equal(a.data().family.length, 5);
  }
  a.handleDeleteFamily("family_5");
  assert.equal(a.data().family.length, 4);
});

test("保険CSV・TSV・桁区切り、曖昧な入力と不正数値の拒否", () => {
  const a = app();
  const csv = '8,34,"12,000","180,000","9,000",75%,"5,000",7年';
  const row = a.parseDollarInsuranceScheduleText(csv)[0];
  assert.equal(row.cashValueUsd, 9000);
  assert.equal(row.deathBenefitUsd, 180000);
  assert.equal(row.cumulativePremiumUsd, 12000);
  assert.equal(a.parseDollarInsuranceScheduleText("8\t34\t12,000 USD\t180,000\t9,000\t75%\t5,000\t")[0].cashValueUsd, 9000);
  for (const invalid of [csv.replaceAll('"', ''), '8,34,"12,000,0,0,0,0,', "1,27,abc,10,0,0,0,", "1,27,0", csv + "\n" + csv]) {
    assert.throws(() => a.parseDollarInsuranceScheduleText(invalid));
  }
});

test("保険の返戻率をグラフ・表・サマリーで統一、明示0と未入力を区別", () => {
  const a = app(seeded());
  for (const [rate, premium, expected] of [["", 20000, 105], ["0", 20000, 0], ["", 0, 0], ["75.5", 20000, 75.5]]) {
    const policy = a.data().dollarInsurance;
    policy.targetFamilyMemberId = "a";
    policy.schedule = a.parseDollarInsuranceScheduleText("1,34," + premium + ",0,21000," + rate + ",0,");
    const { data, results } = a.preparePlan(a.data());
    assert.equal(results[0].dollarInsuranceReturnRate, expected);
    assert.equal(a.getDollarInsuranceSummary(data).returnRate, expected);
    assert.equal(a.getDollarInsuranceDisplayReturnRate(data.dollarInsurance.schedule[0]), expected);
  }
});

// Ver.1.5：金額はすべて架空。基準日・返済表以外の条件を0に揃える。
function plan(a, cash = 5000000, balance = 0, payment = 0) {
  const d = example();
  Object.assign(d.assets, { cash, investments: 0, otherAssets: 0, liabilities: balance, otherLiabilities: 0 });
  d.events = [];
  d.income.salary = 0;
  d.expenses = { monthlyItems: [], annualItems: [] };
  d.mortgage = { currentBalance: balance, monthlyPayment: payment, annualInterestRate: 0, expenseMode: "auto" };
  return a.preparePlan(d).data;
}

function anchor(d, date, amounts = {}) {
  d.settings.baseDate = date;
  d.settings.remaining = { forDate: date, ...amounts };
}

test("6月30日終了時の560万円＋残り90万円、翌年は通年", () => {
  const a = app();
  const d = plan(a, 5600000);
  d.income.salary = 4800000;
  d.expenses.monthlyItems = [{ id: "food", name: "家計", amount: 250000 }];
  anchor(d, "2026-06-30");
  assert.ok(a.remainingCashFlow(d).approximate);
  const [one, two] = a.preparePlan(d).results;
  assert.equal(one.annualBalance, 900000);
  assert.equal(one.endAssets, 6500000);
  assert.equal(two.endAssets, 8300000);
});

test("12月17日 賞与受取済み・残額0と未確認の区別", () => {
  const a = app();
  const d = plan(a);
  d.income.bonus = 1000000;
  d.expenses.annualItems.push({ id: "tax", amount: 60000 });
  anchor(d, "2026-12-17", { salary: 0, bonus: 0, allowance: 0, otherIncome: 0, monthly: 100000, annual: 0 });
  assert.equal(a.remainingCashFlow(d).approximate, false);
  const [one, two] = a.preparePlan(d).results;
  assert.equal(one.endAssets, 4900000);
  assert.equal(two.annualIncome, 1000000);
  assert.equal(two.regularExpenses, 60000);
  d.settings.remaining.bonus = null;
  const unknown = a.calculateLifePlan(d)[0];
  assert.equal(unknown.annualIncome, 0);
  assert.equal(unknown.remaining.sources.bonus, "要確認");
  assert.equal(unknown.annualPlan.income, 1000000);
  d.income.bonusSchedule = [{ month: 12, day: 18, amount: 1000000 }];
  assert.equal(a.calculateLifePlan(d)[0].annualIncome, 1000000);
  d.settings.baseDate = "2026-12-18";
  assert.throws(() => a.preparePlan(d), /基準日/);
});

test("支払済み・基準日以前のイベント除外、同月の日付不明は要確認、年末は残額なし", () => {
  const a = app();
  const d = plan(a, 5000000, 100000, 80000);
  anchor(d, "2026-06-15");
  d.income.bonus = 100000;
  d.events = [{ scheduledDay: 15 }, { scheduledDay: 16 }, { paid: true }, {}, { scheduledMonth: 4 }]
    .map((row,i) => ({ id: "e" + i, name: "テスト", scheduledYear: 2026, scheduledMonth: 6, amount: 200, ...row }));
  const partial = a.preparePlan(d).results[0];
  assert.equal(partial.eventExpenseTotal, 200);
  assert.ok(partial.remaining.checks.some(item => item.key === "events"));
  d.events[3].scheduledDay = 30;
  assert.equal(a.preparePlan(d).results[0].eventExpenseTotal, 400);
  anchor(d, "2026-12-31");
  const [one, two] = a.preparePlan(d).results;
  assert.equal(one.endAssets, 5000000);
  assert.equal(one.mortgageEndBalance, 100000);
  assert.equal(two.mortgageAnnualPayment, 100000);
  d.settings.startYear = 2027;
  assert.equal(a.preparePlan(d).results[0].startAssets, 5000000);
});

test("最終返済は8万円、2万円。完済後は0円、手動明細はIDで除外・保持", () => {
  const a = app();
  const d = plan(a, 5000000, 100000, 80000);
  d.expenses.monthlyItems.push({ id: "old", name: "改名後", amount: 80000 }, { id: "other", name: "住宅ローン", amount: 1 });
  d.mortgage.linkedItemId = "old";
  d.mortgage.rateChanges.push({ id: "future", month: "2026-04", rate: 9 });
  const p = a.projectMortgage(d);
  assert.equal(p.payoff, "2026-02");
  assert.deepEqual(Array.from(p.years[0].months, m => m.payment), [80000, 20000]);
  const [one, two] = a.preparePlan(d).results;
  assert.equal(one.mortgageAnnualPayment, 100000);
  assert.equal(one.regularExpenses, 100012);
  assert.equal(two.regularExpenses, 12);
  assert.equal(two.mortgageAnnualPayment, 0);
  d.mortgage.expenseMode = "manual";
  assert.equal(a.calculateLifePlan(d)[1].regularExpenses, 960012);
  assert.equal(d.expenses.monthlyItems[0].amount, 80000);
});

test("通常120万円＋12月繰上300万円、残高580万円・純資産不変", () => {
  const a = app();
  const d = plan(a, 10000000, 10000000, 100000);
  d.mortgage.prepayments.push({ id: "x", month: "2026-12", amount: 3000000 });
  const one = a.preparePlan(d).results[0];
  assert.equal(one.mortgageAnnualPayment, 1200000);
  assert.equal(one.regularExpenses, 1200000);
  assert.equal(one.mortgagePrepayment, 3000000);
  assert.equal(one.mortgageEndBalance, 5800000);
  assert.equal(one.endAssets, 5800000);
  assert.equal(one.estimatedNetAssets, a.calculateNetAssets(d));
  const before = a.projectMortgage(d, { withoutPrepayments: true });
  assert.equal(a.monthNumber(before.payoff) - a.monthNumber(a.projectMortgage(d).payoff), 30);
});

test("基準日までの返済と繰上を再計上しない。月末指定・連動時の初年度残額", () => {
  const a = app();
  const d = plan(a, 5000000, 2000000, 80000);
  d.mortgage.paymentDay = 31;
  d.mortgage.prepayments.push({ id: "x", month: "2026-02", amount: 300000 });
  anchor(d, "2026-02-28", { monthly: 0 });
  assert.equal(a.preparePlan(d).results[0].regularExpenses, 800000);
  assert.equal(a.projectMortgage(d).years[0].months[0].date, "2026-03-31");
  anchor(d, "2026-02-27");
  assert.equal(a.preparePlan(d).results[0].totalExpenses, 1180000);
});

test("複数金利と繰上、返済額継続、利息軽減、残高超過を制限", () => {
  const a = app();
  const d = plan(a, 5000000, 1000000, 10000);
  d.mortgage.rateChanges.push({ id: "r2", month: "2026-04", rate: 2.05, payment: 20000 },
    { id: "r1", month: "2026-02", rate: 1.5 });
  d.mortgage.prepayments.push({ id: "p1", month: "2026-02", amount: 200000 },
    { id: "p2", month: "2026-03", amount: 100000 });
  const p = a.projectMortgage(d);
  const months = p.years[0].months;
  assert.equal(months[0].rate, 0);
  assert.equal(months[1].payment, 10000);
  assert.equal(months[1].interest, 1237.5);
  assert.equal(months[2].opening, 781237.5);
  assert.equal(months[3].payment, 20000);
  assert.equal(months[3].rate, 2.05);
  assert.ok(p.totalInterest < a.projectMortgage(d, { withoutPrepayments: true }).totalInterest);
  d.mortgage.prepayments.push({ id: "p3", month: "2026-05", amount: 9000000 });
  const capped = a.projectMortgage(d);
  assert.match(capped.warnings[0], /上限|超える/);
  assert.equal(capped.years[0].mortgageEndBalance, 0);
  assert.equal(capped.payoff, "2026-05");
});

test("利息以下の返済は警告し完済を断定しない", () => {
  const a = app();
  const d = plan(a, 5000000, 1000000, 10000);
  d.mortgage.annualInterestRate = 12;
  for (const amount of [10000, 9000]) {
    d.mortgage.monthlyPayment = amount;
    const p = a.projectMortgage(d);
    assert.equal(p.payoff, null);
    assert.match(p.warnings[0], /利息以下/);
    assert.equal(p.years[0].mortgageEndBalance, 1000000);
  }
});

// 操作日ではなく入力された基準日で、資産保存時と同じ候補データを更新する。
function assetSave(a, date, amount) {
  return a.saveChange("実績記録前", "完了", d => {
    anchor(d, date);
    d.assets.cashAccounts[0].amount = amount;
    a.recordAssetChange(d, a.data(), "実績");
  });
}

test("同じ日3回で1件、別日2回で3件。編集・削除は現在資産と予測から独立", () => {
  const a = app(seeded());
  assert.equal(a.data().balanceSnapshots.length, 0);
  assert.equal(a.data().settings.baseDate, undefined);
  assert.equal(a.data().mortgage.expenseMode, "manual");
  assert.ok(assetSave(a, "2026-01-30", 100));
  const first = a.data().balanceSnapshots[0];
  assert.ok(assetSave(a, "2026-01-30", 200));
  assert.ok(assetSave(a, "2026-01-30", 300));
  assert.equal(a.data().balanceSnapshots.length, 1);
  assert.equal(a.data().balanceSnapshots[0].id, first.id);
  assert.equal(a.data().balanceSnapshots[0].createdAt, first.createdAt);
  assert.ok(assetSave(a, "2026-02-14", 400));
  assert.ok(assetSave(a, "2026-02-28", 500));
  const d = a.data();
  assert.equal(d.balanceSnapshots.length, 3);
  d.assets.cashAccounts[0].name = "変更後";
  assert.notEqual(d.balanceSnapshots[0].cashAccounts[0].name, "変更後");
  assert.equal(d.balanceSnapshots[0].cash, 300);
  const before = JSON.stringify(a.calculateLifePlan(d));
  const values = structuredClone(d.balanceSnapshots[0]);
  values.cashAccounts[0].amount = 900;
  a.writeSnapshot(d, values, first.id);
  assert.equal(d.balanceSnapshots[0].cash, 900);
  assert.equal(d.assets.cashAccounts[0].amount, 500);
  assert.throws(() => a.writeSnapshot(d, values), /同じ基準日/);
  d.balanceSnapshots.pop();
  assert.equal(JSON.stringify(a.calculateLifePlan(d)), before);
});

test("比較は前月・前年同月・前年の最終記録、未記録は0円ではない", () => {
  const a = app();
  const dates = ["2026-01-10", "2026-01-02", "2025-12-29", "2025-12-01", "2025-01-19", "2025-01-01"];
  const rows = dates.map(baseDate => ({ baseDate }));
  assert.deepEqual(Array.from(a.compareSnapshots(rows), row => row.baseDate), [dates[1], dates[2], dates[4], dates[2]]);
  assert.ok(a.compareSnapshots(rows.slice(0, 1)).every(row => row === undefined));
});

test("収支・金利だけの変更は履歴を更新しない。インポート・復元・再読込の履歴は増えない", () => {
  const a = app(seeded());
  assert.ok(assetSave(a, "2026-02-10", 1000000));
  const initial = JSON.stringify(a.data().balanceSnapshots);
  assert.ok(a.saveChange("設定", "完了", d => {
    d.income.salary = 500000;
    d.expenses.monthlyItems[0].amount = 20000;
    d.mortgage.rateChanges.push({ id: "rate", month: "2027-01", rate: 1.65 });
    d.mortgage.prepayments.push({ id: "early", month: "2027-02", amount: 10000 });
    a.recordAssetChange(d, a.data(), "実績");
  }));
  const json = JSON.parse(a.backupText());
  assert.equal(JSON.stringify(json.balanceSnapshots), initial);
  assert.ok(a.replacePlan(json, "復元", "完了"));
  assert.deepEqual(JSON.parse(JSON.stringify(app(a.store).data())), json);
  assert.ok(assetSave(a, "2026-03-01", 500000));
  assert.ok(a.replacePlan(JSON.parse(a.store.get(HISTORY))[0].data, "復元", "完了"));
  assert.equal(a.backupText(), JSON.stringify(json, null, 2));
});

test("保存容量不足で履歴と資産の片方だけを更新しない", () => {
  const a = app(seeded());
  assert.ok(assetSave(a, "2026-01-01", 5000));
  const original = a.backupText();
  const storage = a.store.get(KEY);
  const set = a.localStorage.setItem;
  a.localStorage.setItem = (key, value) => {
    if (key === KEY) throw Object.assign(Error(), { name: "QuotaExceededError" });
    set(key, value);
  };
  assert.equal(assetSave(a, "2026-01-02", 0), false);
  assert.equal(a.backupText(), original);
  assert.equal(a.store.get(KEY), storage);
  assert.match(a.notice(), /容量/);
});

test("不正な基準日・イベント日・履歴・連動先・金利・繰上返済を拒否", () => {
  const a = app(seeded());
  assert.ok(assetSave(a, "2026-02-10", 10000));
  for (const change of [
    d => anchor(d, "2026-02-29"),
    d => { d.settings.remaining.salary = -1; },
    d => { d.balanceSnapshots[0].netAssets++; },
    d => { d.balanceSnapshots[0].cashAccounts.push(null); },
    d => { d.balanceSnapshots.push({ ...d.balanceSnapshots[0], id: "copy" }); },
    d => Object.assign(d.events[0], { scheduledMonth: 4, scheduledDay: 31 }),
    d => Object.assign(d.mortgage, { expenseMode: "auto", linkedItemId: "missing" }),
    d => { d.mortgage.paymentDay = 32; },
    d => { d.mortgage.prepayments = [{ id: "x", amount: -1, month: "2027-01" }]; },
    d => { d.mortgage.rateChanges = ["x", "y"].map(id => ({ id, month: "2027-01", rate: 1.2 })); }
  ]) {
    const d = JSON.parse(a.backupText());
    change(d);
    assert.throws(() => a.preparePlan(d));
  }
});

test("架空の月次履歴10年分と10世代の退避データ量", () => {
  const a = app(seeded());
  const d = a.data();
  for (let i = 0; i < 120; i++) {
    const baseDate = a.planMonth(2016 + Math.floor(i / 12), i % 12 + 1) + "-01";
    a.writeSnapshot(d, { ...a.snapshotInputs(d), baseDate, memo: "架空データ" });
  }
  assert.equal(a.preparePlan(d).data.balanceSnapshots.length, 120);
  const size = JSON.stringify(d).length;
  const history = Array.from({ length: 10 }, (_, i) => ({ reason: "更新前", savedAt: new Date().toISOString(),
    data: { ...d, income: { salary: i } } }));
  console.log("UTF-16目安（バイト） 本体", 2 * size, "10世代込み", 2 * (size + JSON.stringify(history).length));
});

test("万円表示：小さな赤字、黒字、ゼロ、長い金額を区別する", () => {
  const a = app();
  assert.equal(a.formatMan(-1, true), "−0.0001");
  assert.equal(a.formatMan(0, true), "0");
  assert.equal(a.formatMan(100000, true), "+10");
  assert.equal(a.formatMan(10000000000), "1,000,000");
});

test("資産構成：端数を配分し、0円なら比率を作らない", () => {
  const a = app();
  for (const values of [[1, 1, 1], [1, 1, 4], [0, 2, 5], [0, 0, 9]]) {
    const original = [...values];
    const pct = a.compositionPercentages(values, values.reduce((s, n) => s + n, 0));
    assert.equal(pct.reduce((s, n) => s + n, 0), 100);
    assert.ok(pct.every(Number.isInteger));
    assert.deepEqual(values, original);
  }
  assert.equal(a.compositionPercentages([0, 0, 0], 0).length, 0);
});

// Ver.1.6 試作2：年額と基準日後の見込みを同じ入力で検算する。
function decemberPlan(a) {
  const d = plan(a, 7278000, 26500000, 80000);
  d.income = { salary: 3240000, bonus: 3000000 };
  d.expenses.annualItems = [
    { id: "tax", name: "固都税", amount: 150000 },
    { id: "car", name: "自動車税", amount: 30000 }
  ];
  d.events = [
    { id: "a", name: "出産関係", scheduledYear: 2026, amount: 200000, paid: true },
    { id: "b", name: "年度中調整", scheduledYear: 2026, amount: 6240000, excluded: true }
  ];
  anchor(d, "2026-12-28", { bonus: 0, annual: 0 });
  return d;
}

test("年間登録624万円は参考のみ。受取済み、支払済みと計算対象外を区別", () => {
  const a = app();
  const [r, next] = a.preparePlan(decemberPlan(a)).results;
  assert.equal(r.annualPlan.income, 6240000);
  assert.equal(r.annualPlan.eventExpenses, 200000);
  assert.equal(r.annualPlan.regular, 180000 + 12 * 80000);
  assert.equal(r.annualPlan.total, r.annualPlan.regular + 200000);
  assert.equal(r.annualPlan.balance, 6240000 - r.annualPlan.total);
  assert.equal(r.annualIncome, 0);
  assert.equal(r.totalExpenses, 0);
  assert.equal(r.annualBalance, 0);
  assert.equal(r.provisional, false);
  assert.equal(r.endAssets, 7278000);
  assert.equal(r.estimatedNetAssets, -19222000);
  assert.equal(next.startAssets, 7278000);
  assert.equal(next.annualIncome, 6240000);
  assert.equal(next.regularExpenses, 180000 + 12 * 80000);
});

test("12月30日の支払は残りと年間計画に各1回、繰越は3万円だけ減少", () => {
  const a = app(), d = decemberPlan(a);
  d.events.push({ id: "c", name: "予定", scheduledYear: 2026, scheduledMonth: 12, scheduledDay: 30, amount: 30000 });
  const [r, next] = a.preparePlan(d).results;
  assert.equal(r.annualPlan.eventExpenses, 230000);
  assert.equal(r.eventExpenseTotal, 30000);
  assert.equal(r.annualBalance, -30000);
  assert.equal(r.endAssets, 7248000);
  assert.equal(next.startAssets, 7248000);
});

test("未指定の賞与・その他収入・年払い・当年イベントは暫定。名前で除外しない", () => {
  const a = app(), d = decemberPlan(a);
  anchor(d, "2026-12-28");
  d.income.otherIncome = 1234;
  delete d.events[0].paid;
  delete d.events[1].excluded;
  const [r, next] = a.preparePlan(d).results;
  assert.equal(r.endAssets, 7278000);
  assert.equal(r.annualPlan.eventExpenses, 6440000);
  assert.equal(r.remaining.checks.length, 6);
  assert.equal(r.provisional, true);
  assert.equal(next.provisional, true);
  assert.equal(next.startAssets, 7278000);
  d.events[1].scheduledMonth = 12;
  d.events[1].scheduledDay = 29;
  assert.equal(a.calculateLifePlan(d)[0].eventExpenseTotal, 6240000);
});

test("賞与の複数回、一部受取、基準日当日・翌日、支払分割と未配分", () => {
  const a = app(), d = plan(a);
  anchor(d, "2026-06-15");
  d.income.bonus = 3000000;
  d.income.bonusSchedule = [{ month: 6, day: 15, amount: 1000000 }, { month: 6, day: 16, amount: 500000 },
    { month: 12, amount: 1500000 }];
  d.income.otherIncome = 20000;
  d.income.otherIncomeSchedule = [{ amount: 10000, settledOn: "2026-06-10" }, { month: 6, amount: 10000 }];
  d.expenses.annualItems = [{ id: "tx", amount: 180000, schedule: [
    { month: 4, amount: 50000 }, { month: 6, amount: 20000 }, { month: 9, amount: 60000 },
    { month: 10, amount: 30000, settledOn: "2026-06-15" }
  ] }];
  const [r, next] = a.preparePlan(d).results;
  assert.equal(r.annualIncome, 2000000);
  assert.equal(r.regularExpenses, 60000);
  assert.equal(r.remaining.sources.bonus, "自動計算");
  assert.equal(r.remaining.checks.length, 3);
  assert.equal(r.annualPlan.regular, 180000);
  assert.equal(next.annualIncome, 3020000);
  assert.equal(next.regularExpenses, 180000);
  Object.assign(d.settings.remaining, { bonus: 12345, annual: 0, otherIncome: 0 });
  const confirmed = a.preparePlan(d).results[0];
  assert.equal(confirmed.annualIncome, 12345);
  assert.equal(confirmed.regularExpenses, 0);
  assert.equal(confirmed.provisional, false);
  assert.equal(confirmed.remaining.sources.annual, "手入力");
  assert.equal(confirmed.annualPlan.income, 3020000);
});

test("翌月から給与・手当・毎月支出を概算。月内残額の上書き、基準日変更、翌年の済み解除", () => {
  const a = app(), d = plan(a);
  d.income = { salary: 1200000, allowance: 120000, bonus: 400000,
    bonusSchedule: [{ month: 12, amount: 400000, settledOn: "2026-01-01" }] };
  d.expenses.monthlyItems = [{ id: "food", amount: 1000 }];
  anchor(d, "2026-01-01");
  const r = a.preparePlan(d).results[0];
  assert.equal(r.annualIncome, 1210000);
  assert.equal(r.regularExpenses, 11000);
  assert.equal(r.remaining.sources.salary, "概算");
  Object.assign(d.settings.remaining, { salary: 0, monthly: 0, allowance: 1 });
  assert.equal(a.calculateLifePlan(d)[0].annualBalance, 1);
  d.settings.baseDate = "2026-02-01";
  assert.equal(a.remainingCashFlow(d).income, 1100000);
  anchor(d, "2027-01-01");
  d.settings.baseYear = d.settings.startYear = 2027;
  assert.equal(a.preparePlan(d).results[0].annualIncome, 1610000);
});

test("12月31日は未設定を含め残りゼロ。年額や翌年は消さない", () => {
  const a = app(), d = decemberPlan(a);
  anchor(d, "2026-12-31");
  d.events[0].paid = false;
  const [r, next] = a.preparePlan(d).results;
  assert.equal(r.totalExpenses, 0);
  assert.equal(r.annualIncome, 0);
  assert.equal(r.provisional, false);
  assert.equal(r.annualPlan.income, 6240000);
  assert.equal(r.annualPlan.eventExpenses, 200000);
  assert.equal(next.startAssets, 7278000);
});

test("ローンの基準日後の通常・繰上返済と手入力した生活費は各1回のみ", () => {
  const a = app(), d = decemberPlan(a);
  d.mortgage.paymentDay = 29;
  d.mortgage.linkedItemId = "loan";
  d.expenses.monthlyItems = [{ id: "loan", amount: 80000 }, { id: "food", amount: 10000 }];
  d.mortgage.prepayments = [{ id: "p", month: "2026-12", amount: 100000 }];
  d.settings.remaining.monthly = 3000;
  const r = a.preparePlan(d).results[0];
  assert.equal(r.regularExpenses, 83000);
  assert.equal(r.mortgagePrepayment, 100000);
  assert.equal(r.annualBalance, -183000);
  assert.equal(r.annualPlan.prepayment, 100000);
  assert.equal(r.annualPlan.regular, 90000 * 12 + 180000);
  d.mortgage.paymentDay = 28;
  assert.equal(a.preparePlan(d).results[0].annualBalance, -3000);
});

test("不正な支払予定・年額超過・対象外フラグを拒否", () => {
  const a = app(), d = decemberPlan(a);
  for (const bad of [null, {}, { amount: 0 }, { amount: -1 }, { amount: 1, month: 13 },
    { amount: 1, day: 2 }, { amount: 1, month: 2, day: 30 }, { amount: 1, settledOn: "不明" },
    { amount: 3000001 }]) {
    d.income.bonusSchedule = [bad];
    assert.throws(() => a.preparePlan(d));
  }
  delete d.income.bonusSchedule;
  d.expenses.annualItems[0].schedule = [{ amount: 100000 }, { amount: 50001 }];
  assert.throws(() => a.preparePlan(d), /年額/);
  delete d.expenses.annualItems[0].schedule;
  d.events[0].excluded = "false";
  assert.throws(() => a.preparePlan(d), /対象外/);
});

test("旧JSONの読込だけでは上書きせず、予定・対象外の保存、復元、再取込", () => {
  const raw = JSON.stringify(example()), a = app(new Map([[KEY, raw]]));
  assert.equal(a.store.get(KEY), raw);
  assert.equal(a.calculateLifePlan(a.data())[0].endAssets, 6200000);
  a.saveChange("予定設定", "完了", d => {
    anchor(d, "2026-10-01");
    d.income.bonus = 80000;
    d.income.bonusSchedule = [{ month: 12, amount: 80000 }];
    d.expenses.annualItems[0].schedule = [{ month: 5, amount: 200000 }];
    d.events[0].excluded = true;
  });
  const updated = JSON.parse(a.store.get(KEY));
  assert.equal(updated.events[0].excluded, true);
  assert.equal(a.preparePlan(updated).results[0].remaining.amounts.bonus, 80000);
  const original = JSON.parse(a.store.get(HISTORY))[0].data;
  a.replacePlan(original, "復元", "完了");
  assert.equal(a.calculateLifePlan(a.data())[0].endAssets, 6200000);
  a.replacePlan(updated, "再取込", "完了");
  assert.equal(a.data().expenses.annualItems[0].schedule[0].month, 5);
  assert.equal(a.data().events[0].excluded, true);
});

// Ver.1.6 試作3：全て架空の条件。正解表は計算関数から生成しない。
test("毎月切り捨て：年をまたぐ金利変更と6か月の元金・利息・残高", () => {
  const a = app(), d = plan(a, 5000000, 3210987, 41000);
  anchor(d, "2026-12-16");
  Object.assign(d.mortgage, { interestRounding: "floor", annualInterestRate: 0.5, paymentDay: 15,
    rateChanges: [{ id: "r", month: "2027-01", rate: 2.45 }] });
  const [base, next] = a.projectMortgage(d).years;
  assert.equal(base.months.length, 0);
  assert.equal(base.mortgageEndBalance, 3210987);
  const half = next.months.slice(0, 6);
  assert.equal(half[0].date, "2027-01-15");
  assert.ok(half.every(m => m.rate === 2.45 && m.payment === 41000));
  assert.deepEqual(Array.from(half, m => [m.principal, m.interest, m.balance]), [
    [34445, 6555, 3176542], [34515, 6485, 3142027], [34586, 6414, 3107441],
    [34656, 6344, 3072785], [34727, 6273, 3038058], [34798, 6202, 3003260]
  ]);
  assert.equal(half.reduce((s, m) => s + m.interest, 0), 38273);
  assert.equal(half.reduce((s, m) => s + m.principal, 0), 207727);
});

test("毎月切り捨て：整数境界の1円差、小数金利と指数表記", () => {
  const a = app(), d = plan(a, 5000000, 120000, 5000);
  for (const [rate, balance, expected] of [
    [0.29, 120000, 29], [0.29, 119999, 28], [0.29, 120001, 29], [0.12345, 120000000, 12345],
    [1e-7, 12000000000, 1], [0, 1, 0], [100, 120, 10]
  ]) {
    Object.assign(d.mortgage, { currentBalance: balance, annualInterestRate: rate, interestRounding: "floor" });
    assert.equal(a.projectMortgage(d).years[0].months[0].interest, expected);
  }
});

test("基準日翌日の返済を含み、当日までの返済と繰上を含まない。変更後も履歴は不変", () => {
  const a = app(), d = plan(a, 3000000, 1000000, 20000);
  Object.assign(d.mortgage, { interestRounding: "floor", annualInterestRate: 0.9, paymentDay: 8,
    prepayments: [{ id: "extra", month: "2026-12", amount: 50000 }] });
  anchor(d, "2026-12-07");
  a.writeSnapshot(d, { ...a.snapshotInputs(d), memo: "過去の記録" });
  const saved = JSON.stringify(d.balanceSnapshots);
  const [dec, jan] = a.preparePlan(d).results;
  assert.equal(dec.regularExpenses, 20000);
  assert.equal(dec.mortgagePrepayment, 50000);
  assert.equal(dec.mortgageEndBalance, 930750);
  d.mortgage.currentBalance = d.assets.liabilities = dec.mortgageEndBalance;
  d.assets.cashAccounts[0].amount = dec.endAssets;
  for (const date of ["2026-12-08", "2026-12-09", "2026-12-31"]) {
    anchor(d, date);
    const [base, next] = a.preparePlan(d).results;
    assert.equal(base.totalExpenses, 0);
    assert.equal(base.mortgageEndBalance, dec.mortgageEndBalance);
    assert.equal(next.mortgageEndBalance, jan.mortgageEndBalance);
    assert.equal(next.endAssets, jan.endAssets);
    assert.equal(a.projectMortgage(d).years[1].months[0].date, "2027-01-08");
  }
  assert.equal(JSON.stringify(d.balanceSnapshots), saved);
});

test("切り捨てと自動連動：年計・通常支出・純資産、返済額変更、繰上ありなしの比較", () => {
  const a = app(), d = plan(a, 6000000, 2100000, 30000);
  d.expenses.monthlyItems = [{ id: "old", amount: 90000 }, { id: "living", amount: 1234 }];
  Object.assign(d.mortgage, { interestRounding: "floor", annualInterestRate: 1.125, linkedItemId: "old",
    rateChanges: [{ id: "r1", month: "2026-03", rate: 1.52 },
      { id: "r2", month: "2026-04", rate: 1.525, payment: 35000 }],
    prepayments: [{ id: "p", month: "2026-06", amount: 400000 }] });
  anchor(d, "2026-01-31", { monthly: 321 });
  const p = a.projectMortgage(d);
  const before = a.projectMortgage(d, { withoutPrepayments: true });
  assert.ok(p.totalInterest < before.totalInterest);
  assert.ok(p.payoff < before.payoff);
  const first = p.years[0].months;
  assert.equal(first[1].payment, 30000);
  assert.equal(first[1].rate, 1.52);
  assert.equal(first[2].payment, 35000);
  assert.equal(first[2].rate, 1.525);
  const rows = a.preparePlan(d).results;
  for (const [i, r] of rows.entries()) {
    const sum = field => p.years[i].months.reduce((s, m) => s + m[field], 0);
    const living = i ? 1234 * 12 : 321;
    assert.equal(r.mortgageAnnualPayment, sum("payment"));
    assert.equal(r.mortgageAnnualPrincipal, sum("principal"));
    assert.equal(r.mortgageAnnualInterest, sum("interest"));
    assert.equal(sum("payment"), sum("principal") + sum("interest"));
    assert.equal(r.mortgageEndBalance, r.mortgageStartBalance - sum("principal") - sum("prepayment"));
    assert.equal(r.regularExpenses, living + sum("payment"));
    assert.equal(r.endAssets, r.startAssets - r.regularExpenses - sum("prepayment"));
    assert.equal(r.estimatedNetAssets, r.startAssets - r.mortgageStartBalance - living - sum("interest"));
  }
  d.mortgage.expenseMode = "manual";
  assert.equal(a.calculateLifePlan(d)[1].regularExpenses, (90000 + 1234) * 12);
});

test("毎月切り捨て：金利ゼロおよび利息付き最終月は必要額のみ。完済後は返済停止", () => {
  const a = app(), d = plan(a, 500000, 100000, 80000);
  d.mortgage.interestRounding = "floor";
  for (const [rate, last] of [[0, 20000], [1.2, 20120]]) {
    d.mortgage.annualInterestRate = rate;
    const p = a.projectMortgage(d);
    assert.equal(p.payoff, "2026-02");
    assert.deepEqual(Array.from(p.years[0].months, m => m.payment), [80000, last]);
    assert.equal(p.years[0].mortgageEndBalance, 0);
    const [first, second] = a.preparePlan(d).results;
    assert.equal(first.regularExpenses, 80000 + last);
    assert.equal(second.regularExpenses, 0);
    assert.equal(second.mortgageAnnualInterest, 0);
  }
});

test("旧JSONは従来方式、方式変更だけでは履歴を作らない。保存・再読込・退避復元・不正値の拒否", () => {
  const original = plan(app(), 500000, 100001, 5000);
  delete original.mortgage.interestRounding;
  original.mortgage.annualInterestRate = 1.2;
  anchor(original, "2026-03-01");
  const raw = JSON.stringify(original), store = new Map([[KEY, raw]]);
  const a = app(store);
  assert.equal(store.get(KEY), raw);
  assert.equal(a.data().mortgage.interestRounding, "legacy");
  const legacy = a.projectMortgage(a.data()).years[0].months[0].interest;
  assert.ok(legacy > 100 && legacy < 101);
  assert.ok(a.saveChange("切替前", "保存", d => {
    const prev = structuredClone(d);
    d.mortgage.interestRounding = "floor";
    a.recordAssetChange(d, prev, "");
  }));
  const reload = app(store);
  assert.equal(reload.data().balanceSnapshots.length, 0);
  assert.equal(reload.projectMortgage(reload.data()).years[0].months[0].interest, 100);
  const exported = JSON.parse(reload.backupText());
  assert.ok(reload.replacePlan(JSON.parse(store.get(HISTORY))[0].data, "復元", "完了"));
  assert.equal(reload.projectMortgage(reload.data()).years[0].months[0].interest, legacy);
  assert.ok(reload.replacePlan(exported, "再取込", "完了"));
  assert.equal(reload.data().mortgage.interestRounding, "floor");
  const before = store.get(KEY);
  exported.mortgage.interestRounding = "invalid";
  assert.equal(reload.replacePlan(exported, "取込", "完了"), false);
  assert.match(reload.notice(), /端数処理/);
  assert.equal(store.get(KEY), before);
});
