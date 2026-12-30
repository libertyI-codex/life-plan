// 任意の実画面テスト。既存のPlaywrightとEdgeを使用し、通信は全件ローカルの応答に差し替えます。
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require(require.resolve("playwright", {
  paths: [__dirname, path.resolve(path.dirname(process.execPath), "..")]
}));
const key = "lifePlanLocal.data.v1";
const history = "lifePlanLocal.backups.v1";
const url = "https://life-plan.invalid/index.html";

async function check(browser, width) {
  const context = await browser.newContext({
    viewport: { width, height: 850 }, isMobile: width <= 430, serviceWorkers: "block"
  });
  const errors = [];
  await context.route("**/*", route => {
    const file = new URL(route.request().url()).pathname.slice(1);
    if (!["app.js", "projection.js", "planning-ui.js", "data.js", "index.html", "style.css"].includes(file)) return route.abort();
    return route.fulfill({ path: path.join(__dirname, "..", file) });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", msg => { if (msg.type() === "warning") errors.push(msg.text()); });
  let confirmation = "";
  let accept = true;
  page.on("dialog", async dialog => {
    confirmation = dialog.message();
    if (accept) await dialog.accept();
    else await dialog.dismiss();
  });
  const read = (k = key) => page.evaluate(name => localStorage.getItem(name), k);
  const status = () => page.textContent("#app-message");
  const submit = id => page.click("#" + id + " button[type=submit]");
  const surface = async () => {
    assert.deepEqual(errors, []);
    const size = await page.evaluate(() => {
      const ids = Array.from(document.querySelectorAll("[id]"), node => node.id);
      return [document.documentElement.clientWidth, document.documentElement.scrollWidth,
        ids.length - new Set(ids).size];
    });
    assert.deepEqual(size, [width, width, 0]);
    assert.equal(await page.locator("#life-plan-table-body tr").count(), 31);
  };
  const tab = (id, target = page) => target.click('.main-tabs [aria-controls="' + id + '-section"]');
  const group = async (name, target = page) => {
    const details = target.locator("#finance-group-" + name);
    if (!await details.evaluate(node => node.open)) await details.locator(":scope > summary").click();
  };
  const mode = id => page.click('.mode-control [aria-controls="' + id + '-view"]');
  const detailMode = async () => { await tab("life-plan"); await mode("detail"); };
  const assertFit = async () => {
    const issues = await page.evaluate(() => {
      const boxes = document.querySelectorAll(".annual-grid, .annual-grid > :not(.year-events), .year-point, .year-point strong, .snapshot-row summary, .member-control, .nisa-member-card");
      return Array.from(boxes).filter(n => n.scrollWidth > n.clientWidth + 1).map(n => n.className + ":" + n.textContent.slice(0, 20));
    });
    assert.deepEqual(issues, []);
    await surface();
  };
  const checkAnnual = async () => {
    assert.equal(await page.evaluate(() => window.scrollY), 0);
    assert.equal(await page.isVisible("#annual-view"), true);
    const years = [];
    const rows = page.locator(".year-line");
    for (;;) {
      years.push(...await rows.evaluateAll(nodes => nodes.map(n => Number(n.dataset.year))));
      assert.deepEqual(await page.locator(".year-point strong").allTextContents(),
        await page.locator(".year-line > :nth-child(3)").allTextContents());
      await assertFit();
      if (await page.isDisabled("#period-next")) break;
      await page.click("#period-next");
    }
    assert.deepEqual(years, await page.evaluate(() => lifePlanResults.map(r => r.year)));
    await page.click("#period-prev");
    const period = await page.inputValue("#year-period");
    for (const selector of [".year-line", ".year-point"]) {
      const opener = page.locator(selector).nth(1);
      await opener.click();
      assert.match(await page.textContent("#sheet-year"), new RegExp(await opener.getAttribute("data-year")));
      assert.ok(await page.isVisible("#year-sheet"));
      if (width < 1000) {
        await page.click(".sheet-close");
        assert.equal(await page.isVisible("#year-sheet"), false);
      }
    }
    await tab("history");
    assert.match(await page.textContent("#history-content"), /未記録/);
    await tab("nisa");
    assert.ok(await page.locator(".nisa-member-card:visible .nisa-record-form-disclosure").isVisible());
    await assertFit();
    await tab("life-plan");
    assert.equal(await page.inputValue("#year-period"), period);
    assert.equal(await read(), null);
    assert.equal(await read(history), null);
  };
  const checkDeposit = async () => {
    const values = () => page.evaluate(() => ({
      years: lifePlanResults.map(r => r.endAssets), income: lifePlanResults.map(r => r.annualIncome),
      nisa: lifePlanData.nisaManagement.members.map(m => getNisaSummaryRow(m)),
      total: calculateTotalAssets(lifePlanData)
    }));
    await tab("finance");
    await page.locator(".balance-date-row button").click();
    await submit("finance-form");
    const first = await values();
    const snapshot = JSON.parse(await read()).balanceSnapshots;
    const today = await page.evaluate(() => getTodayDateString());
    const count = snapshot.length;
    const cash = page.locator("#finance-cash-accounts-list .finance-item-amount").first();
    await group("cash");
    const old = Number(await cash.inputValue());
    await cash.fill(String(old + 100000));
    await tab("nisa");
    await page.locator(".member-control button").last().click();
    await page.locator(".nisa-member-card:visible .nisa-record-form-disclosure summary").click();
    await page.fill("#nisa-nisa-member-2-growth-purchase", "12345");
    await page.locator(".member-control button").first().click();
    await tab("finance");
    assert.equal(Number(await cash.inputValue()), old + 100000);
    await page.click(".finance-actions .secondary-button");
    assert.equal(Number(await cash.inputValue()), old);
    await group("cash");
    await cash.fill(String(old + 100000));
    await submit("finance-form");
    const next = await values();
    assert.deepEqual(next.years, first.years.map(amount => amount + 100000));
    assert.equal(next.total, first.total + 100000);
    assert.deepEqual(next.income, first.income);
    assert.deepEqual(next.nisa, first.nisa);
    const updated = JSON.parse(await read()).balanceSnapshots;
    assert.equal(updated.length, count);
    assert.equal(updated.find(s => s.baseDate === today).totalAssets, next.total);
    assert.equal(updated.filter(s => s.baseDate === today).length, 1);
    await tab("nisa");
    await page.locator(".member-control button").last().click();
    assert.equal(await page.inputValue("#nisa-nisa-member-2-growth-purchase"), "12345");
    await assertFit();
    await submit("nisa-form-nisa-member-2");
    assert.equal(JSON.parse(await read()).nisaManagement.members[1].records[0].growthPurchaseAmount, 12345);
    await page.locator(".member-control button").first().click();
    assert.equal(JSON.parse(await read()).nisaManagement.members[0].records.length, 0);
  };
  const extremes = async () => {
    await tab("life-plan");
    await mode("annual");
    const fake = JSON.parse(await read());
    const start = fake.settings.startYear;
    fake.settings = { startYear: start, endYear: start + 30, baseYear: start };
    fake.mortgage = { currentBalance: 0, annualInterestRate: 0, monthlyPayment: 0 };
    fake.assets = { cash: 0, investments: 0, otherAssets: 0, otherLiabilities: 0, liabilities: 0 };
    fake.expenses = { monthlyItems: [], annualItems: [] };
    fake.income = { salary: 0 };
    fake.events = [];
    await upload(JSON.stringify(fake));
    await page.selectOption("#year-period", String(start));
    assert.ok((await page.locator(".year-point strong").allTextContents()).every(s => s === "0"));
    await tab("finance");
    assert.match(await page.textContent("#asset-summary"), /内訳なし/);
    await tab("life-plan");
    fake.events = [1, 99999999999999, 40].map((amount, i) => ({
      id: String(i), amount, name: "長いイベント名".repeat(50), scheduledYear: i ? start + 1 : start
    }));
    await upload(JSON.stringify(fake));
    await assertFit();
    assert.equal(await page.locator(".year-line").first().locator(".loss").first().textContent(), "−0.0001");
    assert.match(await page.locator(".year-events").last().textContent(), /ほか1件.*合計/);
    assert.deepEqual(await page.locator(".year-point strong").allTextContents(),
      await page.locator(".year-line > :nth-child(3)").allTextContents());
  };
  const checkCutoff = async () => {
    const fake = {
      settings: { startYear: 2026, endYear: 2056, baseYear: 2026, baseDate: "2026-12-28" },
      family: [],
      events: [{ id: "e", name: "出産関係", amount: 200000, scheduledYear: 2026 },
        { id: "a", name: "年度中調整", amount: 6240000, scheduledYear: 2026 }],
      assets: { cash: 7278000, liabilities: 26500000, otherLiabilities: 0 },
      income: { salary: 3240000, bonus: 3000000 },
      expenses: { monthlyItems: [], annualItems: [{ id: "x", name: "固都税", amount: 150000 },
        { id: "y", name: "自動車税", amount: 30000 }] },
      mortgage: { currentBalance: 26500000, monthlyPayment: 80000, annualInterestRate: 1, expenseMode: "auto", paymentDay: 27 }
    };
    await upload(JSON.stringify(fake));
    await page.selectOption("#year-period", "2026");
    await assertFit();
    const openYear = async () => {
      await page.locator(".year-line").first().click();
      await surface();
      return page.textContent("#year-sheet");
    };
    const closeYear = async () => {
      if (width < 1000) await page.click(".sheet-close");
    };
    assert.match(await openYear(), /暫定.*2026-12-29.*7,278,000円.*要確認 5件/);
    await page.click("#annual-plan summary");
    assert.match(await page.innerText("#annual-plan"), /6,240,000円/);
    await closeYear();
    for (const [name, flag] of [["年度中調整", "excluded"], ["出産関係", "paid"]]) {
      await page.locator("#event-list article").filter({ hasText: name }).getByText("編集").click();
      await page.check("#event-" + flag);
      await submit("event-form");
      assert.equal(JSON.parse(await read()).events.find(e => e.name === name)[flag], true);
    }
    await tab("finance");
    await group("income");
    await page.click("#schedule-bonus summary");
    await page.click("#schedule-bonus > button");
    await page.fill("#schedule-bonus [data-part=month]", "12");
    await page.check("#schedule-bonus input[type=checkbox]");
    await surface();
    assert.equal(await page.textContent("#schedule-bonus .installment-status"), "確認済み");
    await group("annual");
    const tax = page.locator("#finance-annual-items-list .schedule-box").first();
    await tax.locator("summary").click();
    await tax.locator(":scope > button").click();
    await tax.locator("[data-part=month]").fill("5");
    await surface();
    await page.click("#remaining-editor summary");
    assert.match(await page.textContent("#source-annual"), /要確認/);
    await page.getByRole("button", { name: "支払済み（0円）", exact: true }).click();
    assert.match(await page.textContent("#source-annual"), /手入力/);
    await submit("finance-form");
    const saved = JSON.parse(await read());
    assert.equal(saved.income.bonusSchedule[0].settledOn, "2026-12-28");
    assert.equal(saved.expenses.annualItems[0].schedule[0].month, 5);
    assert.equal(saved.settings.remaining.annual, 0);
    await page.reload();
    await tab("life-plan");
    await mode("annual");
    await page.selectOption("#year-period", "2026");
    assert.deepEqual(JSON.parse(await read()), saved);
    const sheet = await openYear();
    assert.doesNotMatch(sheet, /暫定|年度中調整/);
    assert.match(sheet, /年末資産見込み7,278,000円.*19,222,000円.*残り収支0円/);
    assert.match(sheet, /年間収入合計6,240,000円.*年間イベント支出200,000円.*出産関係（支払済み）/);
    await closeYear();
    await assertFit();
    await detailMode();
    const consistent = await page.evaluate(() => {
      const index = [...document.querySelectorAll("#life-plan-table th")].findIndex(th => th.textContent === "年末資産");
      const rows = [...document.querySelectorAll("#life-plan-table-body tr")];
      const chart = document.querySelectorAll("#asset-chart .chart-value");
      return lifePlanResults[1].startAssets === 7278000 &&
        lifePlanResults.every((r, i) => chart[i].textContent === formatYen(r.endAssets) &&
          rows[i].cells[index].textContent === formatYenForTable(r.endAssets)) &&
        document.getElementById("dashboard-final-assets").textContent === formatYen(lifePlanResults.at(-1).endAssets);
    });
    assert.ok(consistent);
    await page.click("#show-backup-text-button");
    const backup = await page.inputValue("#backup-json-text");
    assert.deepEqual(JSON.parse(backup), saved);
    await page.fill("#event-name", "追加支出");
    await page.fill("#event-scheduled-year", "2026");
    await page.fill("#event-month", "12");
    await page.fill("#event-day", "30");
    await page.fill("#event-amount", "30000");
    await submit("event-form");
    await mode("annual");
    assert.match(await openYear(), /年末資産見込み7,248,000円.*残り収支-30,000円/);
    await closeYear();
    await upload(backup);
    assert.deepEqual(JSON.parse(await read()), saved);
    await tab("finance");
    await page.fill("#balance-date", "2027-01-01");
    assert.equal(await page.inputValue("#remaining-annual"), "");
    assert.equal(await page.isChecked("#schedule-bonus input[type=checkbox]"), false);
    assert.match(await page.textContent("#source-bonus"), /自動計算.*3,000,000円/);
    await surface();
  };
  // 架空の残高・返済条件。旧形式から端数処理だけを切り替えて再読込する。
  const checkInterest = async () => {
    const fake = {
      settings: { startYear: 2026, endYear: 2056, baseYear: 2026, baseDate: "2026-12-31" },
      family: [], events: [], income: { salary: 0 },
      assets: { cash: 5000000, liabilities: 3210987, otherLiabilities: 0 },
      expenses: { monthlyItems: [{ id: "loan", name: "住居", amount: 41000 }], annualItems: [] },
      mortgage: { currentBalance: 3210987, annualInterestRate: 0.5, monthlyPayment: 41000,
        expenseMode: "auto", paymentDay: 15, linkedItemId: "loan", rateChanges: [
          { id: "rate", month: "2027-01", rate: 2.45, payment: null, memo: "変更" }
        ] }
    };
    await upload(JSON.stringify(fake));
    await tab("finance");
    await group("loan");
    const option = "#loan-interest-rounding";
    assert.equal(await page.inputValue(option), "legacy");
    await page.selectOption(option, "floor");
    await surface();
    await tab("life-plan");
    await tab("finance");
    assert.equal(await page.inputValue(option), "floor");
    await submit("finance-form");
    const saved = JSON.parse(await read());
    assert.equal(saved.mortgage.interestRounding, "floor");
    assert.deepEqual(saved.mortgage.rateChanges, fake.mortgage.rateChanges);
    assert.deepEqual(saved.balanceSnapshots, []);
    await page.reload();
    assert.equal(await page.inputValue(option), "floor");
    await page.click("#installments summary");
    assert.equal(await page.inputValue("#installment-year"), "2027");
    const rows = page.locator("#installments tbody tr");
    assert.deepEqual(await rows.first().locator("td").allTextContents(),
      ["2027-01-15", "3,210,987円", "2.45%", "41,000円", "6,555円", "34,445円", "0円", "3,176,542円"]);
    assert.equal(await rows.nth(5).locator("td").last().textContent(), "3,003,260円");
    await surface();
    const download = page.waitForEvent("download");
    await page.click("#export-json-button");
    const json = fs.readFileSync(await (await download).path(), "utf8");
    assert.deepEqual(JSON.parse(json), saved);
    await page.locator(".backup-history-row button").first().click();
    assert.equal(await page.inputValue(option), "legacy");
    await upload(json);
    assert.equal(await page.inputValue(option), "floor");
    assert.deepEqual(JSON.parse(await read()), saved);
    await surface();
  };
  const upload = async json => {
    await page.evaluate(() => document.getElementById("app-message").textContent = "");
    await page.setInputFiles("#import-json-input", {
      name: "test.json", mimeType: "application/json", buffer: Buffer.from(json)
    });
    await page.waitForFunction(() => document.getElementById("app-message").textContent.length > 0);
  };
  try {
    await page.goto(url);
    await surface();
    await checkAnnual();
    assert.deepEqual(await page.locator("#more-heading ~ section").evaluateAll(nodes => nodes.map(n => n.id)),
      ["event-section", "calculation-settings-section", "mortgage-schedule-section", "dollar-insurance-section",
        "asset-chart-section", "family-section", "dashboard-section", "data-management-section"]);
    const ids = await page.locator(".section-toggle-button").evaluateAll(nodes => nodes.map(n => n.id));
    assert.equal(ids.length, 12);
    for (const id of ids) {
      const panel = id.replace("-section-toggle-button", "");
      if (["life-plan", "history", "finance", "nisa"].includes(panel)) await tab(panel);
      const button = page.locator("#" + id);
      const content = page.locator("#" + await button.getAttribute("aria-controls"));
      for (const open of [false, true]) {
        await button.click();
        assert.equal(await button.getAttribute("aria-expanded"), String(open));
        assert.equal(await content.isVisible(), open);
      }
    }
    assert.equal(await read(history), null);
    await page.click("#save-data-button");
    assert.equal(JSON.parse(await read()).income.salary, 6000000);
    await tab("finance");
    await group("income");
    await page.locator("#finance-income-salary").evaluate(input => {
      const clipboardData = new DataTransfer();
      clipboardData.setData("text/plain", "７，０００，０００");
      input.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
    });
    assert.equal(await page.inputValue("#finance-income-salary"), "7000000");
    assert.match(await page.textContent("#finance-status"), /未保存/);
    await page.fill("#event-name", "未確定のテスト");
    await page.click("#save-data-button");
    assert.match(await status(), /未保存/);
    assert.equal(JSON.parse(await read()).income.salary, 6000000);
    await detailMode();
    await page.evaluate(() => document.querySelector(".table-settings-disclosure").open = true);
    await page.click("#compact-life-plan-table");
    await page.click("#table-column-income");
    assert.equal(await read(history), null);
    await page.fill("#settings-memo", "テスト");
    await submit("calculation-settings-form");
    assert.equal(await page.inputValue("#finance-income-salary"), "7000000");
    assert.equal(await page.inputValue("#event-name"), "未確定のテスト");
    await tab("finance");
    await page.evaluate(() => {
      window.oldSet = Storage.prototype.setItem;
      Storage.prototype.setItem = function (k, v) {
        if (k === "lifePlanLocal.data.v1") throw new DOMException("full", "QuotaExceededError");
        return window.oldSet.call(this, k, v);
      };
    });
    await submit("finance-form");
    assert.match(await status(), /容量/);
    assert.match(await page.textContent("#finance-error"), /容量/);
    assert.equal(await page.inputValue("#finance-income-salary"), "7000000");
    assert.equal(JSON.parse(await read()).income.salary, 6000000);
    await page.evaluate(() => Storage.prototype.setItem = window.oldSet);
    await submit("finance-form");
    assert.equal(JSON.parse(await read()).income.salary, 7000000);
    assert.equal(await page.textContent("#finance-error"), "");
    assert.equal(await page.textContent("#finance-status"), "保存済み");
    assert.equal(await page.inputValue("#event-name"), "未確定のテスト");
    assert.equal(JSON.parse(await read()).events.length, 5);
    const before = await read();
    await upload(JSON.stringify({ ...JSON.parse(before), events: [null] }));
    assert.match(await status(), /中止/);
    assert.equal(await read(), before);
    const legacy = JSON.parse(before);
    delete legacy.assets.otherLiabilities;
    legacy.assets.liabilities = 2300000;
    legacy.mortgage.currentBalance = 2000000;
    legacy.dollarInsurance.scheduleText = "";
    legacy.dollarInsurance.schedule = [{ policyYear: 1, age: 34, cumulativePremiumUsd: 100, cashValueUsd: 105 }];
    accept = false;
    await upload(JSON.stringify(legacy));
    assert.match(confirmation, /総資産.*NISA/);
    assert.equal(await read(), before);
    accept = true;
    await upload(JSON.stringify(legacy));
    assert.equal(await page.inputValue("#finance-other-liabilities"), "");
    await group("income");
    await page.fill("#finance-income-salary", "7100000");
    await submit("finance-form");
    assert.equal(JSON.parse(await read()).assets.liabilities, 2300000);
    await group("other");
    await page.fill("#finance-other-liabilities", "300000");
    await page.check("#confirm-debt-split");
    await group("loan");
    await page.fill("#mortgage-current-balance", "");
    await submit("finance-form");
    assert.match(await status(), /住宅ローン現在残高/);
    assert.equal(JSON.parse(await read()).assets.otherLiabilities, undefined);
    await page.fill("#mortgage-current-balance", "2000000");
    await submit("finance-form");
    await page.reload();
    assert.equal(await page.inputValue("#finance-other-liabilities"), "300000");
    assert.equal(await page.textContent("#dashboard-net-assets"), "1,700,000円");
    await page.selectOption("#dollar-insurance-target-family", "family_1");
    await page.fill("#dollar-insurance-exchange-rate", "160");
    await submit("dollar-insurance-form");
    assert.equal(JSON.parse(await read()).dollarInsurance.schedule.length, 1);
    assert.match(await page.textContent("#dollar-insurance-summary"), /105\.0%/);
    assert.match(await page.textContent(".dollar-insurance-return-rate"), /105\.0%/);
    assert.equal(await page.locator("#life-plan-table-body tr:first-child td:last-child").textContent(), "105.0%");
    await page.fill("#dollar-insurance-schedule-text", '1,34,"12,000",180000,"9,000",0,0,');
    await submit("dollar-insurance-form");
    assert.match(await page.textContent("#insurance-preview"), /12000/);
    assert.equal(JSON.parse(await read()).dollarInsurance.schedule[0].cashValueUsd, 105);
    await submit("dollar-insurance-form");
    assert.match(await page.textContent(".dollar-insurance-return-rate"), /0\.0%/);
    assert.equal(await page.locator(".dollar-insurance-premium-marker").count(), 1);
    await surface();
    await page.click("#show-backup-text-button");
    assert.deepEqual(JSON.parse(await page.inputValue("#backup-json-text")), JSON.parse(await read()));
    const download = page.waitForEvent("download");
    await page.click("#export-json-button");
    const file = await download;
    const json = fs.readFileSync(await file.path(), "utf8");
    assert.deepEqual(JSON.parse(json), JSON.parse(await read()));
    await upload(json);
    assert.deepEqual(JSON.parse(await read()), JSON.parse(json));
    const other = await context.newPage();
    await other.goto(url);
    await tab("finance", other);
    await group("income", other);
    await other.fill("#finance-income-salary", "7300000");
    await other.click("#finance-form button[type=submit]");
    await tab("finance");
    await group("income");
    await page.fill("#finance-income-salary", "7400000");
    await submit("finance-form");
    assert.match(await status(), /別のタブ/);
    assert.equal(await page.inputValue("#finance-income-salary"), "7400000");
    assert.equal(JSON.parse(await read()).income.salary, 7300000);
    await other.close();
    await page.evaluate(k => localStorage.setItem(k, "{broken"), key);
    await page.reload();
    assert.ok(await page.isDisabled("#save-data-button"));
    await page.click("#data-management-section-toggle-button");
    assert.ok(await page.isVisible("#storage-alert"));
    assert.match(await page.textContent("#storage-alert"), /復元/);
    await page.click("#data-management-section-toggle-button");
    assert.equal(await read(), "{broken");
    await page.click("#show-backup-text-button");
    assert.equal(await page.inputValue("#backup-json-text"), "{broken");
    await page.locator(".backup-history-row button").first().click();
    assert.equal(await page.isVisible("#storage-alert"), false);
    assert.equal(JSON.parse(await read()).income.salary, 7100000);
    await page.fill("#family-name", "架空の家族");
    await page.fill("#family-birth-date", "2026-06-01");
    await page.fill("#family-relationship", "子");
    await submit("family-form");
    const member = JSON.parse(await read()).family.at(-1);
    assert.equal(member.name, "架空の家族");
    await page.fill("#event-name", "テスト行事");
    await page.selectOption("#event-target-family", member.id);
    await page.fill("#event-target-age", "8");
    await page.fill("#event-amount", "1000");
    await submit("event-form");
    await page.click("#family-list article:last-child .danger-button");
    assert.match(await status(), /イベント/);
    await page.locator("#event-list article:last-child").getByText("上へ").click();
    assert.equal(JSON.parse(await read()).events.at(-2).name, "テスト行事");
    await page.locator("#event-list article").filter({ hasText: "テスト行事" }).getByText("削除").click();
    await page.click("#family-list article:last-child .danger-button");
    assert.equal(JSON.parse(await read()).family.length, 5);
    await tab("nisa");
    const person = "nisa-member-1";
    for (const [year, purchase, sale] of [["2024", "2400000", "0"], ["2025", "0", "1000000"]]) {
      await page.click("#nisa-member-card-" + person + " .nisa-record-form-disclosure summary");
      await page.fill("#nisa-" + person + "-year", year);
      await page.fill("#nisa-" + person + "-growth-purchase", purchase);
      await page.fill("#nisa-" + person + "-growth-sold", sale);
      await submit("nisa-form-" + person);
    }
    const validNisa = await read();
    if (width < 1000) await page.locator(".nisa-year summary").first().click();
    await page.locator(".nisa-record-actions:visible .danger-button").first().click();
    assert.match(await status(), /2025年.*売却簿価/);
    assert.equal(await read(), validNisa);
    await page.click("#reset-data-button");
    assert.equal(JSON.parse(await read()).income.salary, 6000000);
    assert.deepEqual(JSON.parse(await read(history))[0].data, JSON.parse(validNisa));
    await surface();
    await tab("finance");
    assert.ok(await page.isVisible("#finance-section"));
    assert.equal(JSON.parse(await read()).balanceSnapshots.length, 0);
    assert.deepEqual(await page.locator("main > section").evaluateAll(nodes => nodes.slice(0, 4).map(n => n.id)),
      ["life-plan-section", "finance-section", "history-section", "nisa-section"]);
    await page.fill("#balance-date", "2026-06-30");
    await page.getByRole("button", { name: "受取済み（0円）", exact: true }).click();
    await group("loan");
    await page.selectOption("#loan-expense-mode", "auto");
    const mortgageId = await page.locator("#loan-linked-item option").filter({ hasText: "住宅ローン" }).first().getAttribute("value");
    await page.selectOption("#loan-linked-item", mortgageId);
    await page.fill("#remaining-monthly", "100000");
    for (const [group, month] of [["rateChanges", "2027-01"], ["prepayments", "2027-12"]]) {
      const root = page.locator("#loan-" + group);
      await root.locator("summary").click();
      await root.locator("button").last().click();
      await root.locator("input[type=month]").fill(month);
      await root.locator("input[type=number]").first().fill(group === "rateChanges" ? "1.5" : "500000");
    }
    await surface();
    await submit("finance-form");
    const saved = JSON.parse(await read());
    assert.equal(saved.settings.remaining.bonus, 0);
    assert.equal(saved.settings.remaining.monthly, 100000);
    assert.equal(saved.mortgage.linkedItemId, mortgageId.slice(5));
    assert.equal(saved.balanceSnapshots.length, 1);
    assert.equal(await page.locator(".loan-comparison").count(), 1);
    await tab("life-plan");
    await mode("annual");
    await page.selectOption("#year-period", "2026");
    await page.locator(".year-line").first().click();
    assert.match(await page.textContent("#year-sheet"), /基準日以降の残り収支.*2026-06-30/);
    if (width < 1000) await page.click(".sheet-close");
    await detailMode();
    await page.evaluate(() => document.querySelector(".table-settings-disclosure").open = true);
    await page.check("#table-column-loanPayments");
    const displayed = await page.evaluate(() => {
      const labels = Array.from(document.querySelectorAll("#life-plan-table th"), th => th.textContent);
      const cells = document.querySelector("#life-plan-table-body tr").cells;
      const index = labels.indexOf("年間通常返済");
      return [cells.length === labels.length, cells[index].textContent, formatYenForTable(lifePlanResults[0].mortgageAnnualPayment)];
    });
    assert.equal(displayed[0], true);
    assert.equal(displayed[1], displayed[2]);
    await page.click("#installments summary");
    assert.equal(await page.locator("#installments tbody tr").count(), 6);
    await tab("finance");
    await page.fill("#balance-date", "2026-07-31");
    assert.equal(await page.inputValue("#remaining-bonus"), "");
    await submit("finance-form");
    assert.equal(JSON.parse(await read()).balanceSnapshots.length, 2);
    await tab("history");
    await page.click("#show-investments");
    await page.selectOption("#history-period", "3");
    await page.locator(".history-chart svg").click({ position: { x: 60, y: 40 } });
    assert.equal(await page.inputValue("#history-point"), "2026-06-30");
    await tab("finance");
    await tab("history");
    assert.equal(await page.inputValue("#history-period"), "3");
    assert.equal(await page.inputValue("#history-point"), "2026-06-30");
    await page.getByRole("button", { name: "過去の履歴を追加" }).click();
    await page.fill("#history-date", "2024-01-31");
    await page.fill("#history-cash .finance-item-amount", "10000");
    await page.fill("#history-debt", "20000");
    await surface();
    await submit("snapshot-form");
    assert.equal(JSON.parse(await read()).balanceSnapshots.at(-1).netAssets, -10000);
    await assertFit();
    assert.equal(await page.inputValue("#history-period"), "3");
    const last = page.locator(".snapshot-row").last();
    await last.locator("summary").click();
    await last.getByText("履歴を編集").click();
    await page.fill("#history-memo", "実績テスト");
    await submit("snapshot-form");
    assert.equal(JSON.parse(await read()).balanceSnapshots.at(-1).memo, "実績テスト");
    await last.locator("summary").click();
    await last.getByText("履歴を削除").click();
    assert.equal(JSON.parse(await read()).balanceSnapshots.length, 2);
    await page.reload();
    await tab("finance");
    await group("income");
    await page.fill("#finance-income-salary", "6500000");
    await tab("history");
    const latest = page.locator(".snapshot-row").first();
    await latest.locator("summary").click();
    await latest.getByText("履歴を編集").click();
    await page.fill("#history-memo", "未確定の年収とは独立");
    await page.fill("#history-other", "123456");
    await submit("snapshot-form");
    assert.equal(await page.inputValue("#snapshot-memo"), "未確定の年収とは独立");
    assert.equal(await page.inputValue("#finance-income-salary"), "6500000");
    await tab("finance");
    await submit("finance-form");
    assert.deepEqual(JSON.parse(await read()).assets, saved.assets);
    assert.equal(JSON.parse(await read()).balanceSnapshots.length, 2);
    assert.equal(JSON.parse(await read()).balanceSnapshots.at(-1).otherAssets, 123456);
    assert.equal(JSON.parse(await read()).balanceSnapshots.at(-1).memo, "未確定の年収とは独立");
    await page.fill("#snapshot-memo", "メモのみ");
    await submit("finance-form");
    assert.equal(JSON.parse(await read()).balanceSnapshots.at(-1).otherAssets, 123456);
    const roundTrip = await read();
    await upload(roundTrip);
    assert.deepEqual(JSON.parse(await read()), JSON.parse(roundTrip));
    assert.equal(await page.isChecked("#table-column-loanPayments"), true);
    await group("loan");
    await page.click("#loan-prepayments summary");
    await page.locator("#loan-prepayments .danger-button").click();
    await page.click("#loan-rateChanges summary");
    await page.locator("#loan-rateChanges input[type=number]").first().fill("1.75");
    await submit("finance-form");
    assert.equal(JSON.parse(await read()).mortgage.rateChanges[0].rate, 1.75);
    assert.deepEqual(JSON.parse(await read()).mortgage.prepayments, []);
    await surface();
    await checkDeposit();
    await extremes();
    await checkInterest();
    await checkCutoff();
    console.log(width + "px OK: sections, forms, quota, debt, CSV, JSON, tabs, recovery, cutoff, mortgage rounding, no overflow");
  } catch (error) {
    console.error(width, errors, await status(), error);
    throw error;
  } finally {
    await context.close();
  }
}

(async () => {
  const browser = await chromium.launch({ channel: "msedge", headless: true, args: ["--disable-background-networking"] });
  try {
    const widths = process.argv.slice(2).map(Number);
    const cases = widths.length ? widths : [375, 390, 430, 768, 1280];
    for (let i = 0; i < cases.length; i += 2) {
      const done = await Promise.allSettled(cases.slice(i, i + 2).map(width => check(browser, width)));
      for (const result of done) if (result.status === "rejected") throw result.reason;
    }
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error.message); process.exitCode = 1; });
