// アプリ全体で使う現在のデータと計算結果です。
let lifePlanData = null;
let lifePlanResults = [];
let messageTimerId = null;
let editingEventId = null;
let editingFamilyId = null;
let lifePlanUiState = null;
let editingNisaRecordIds = {};

// 最後に読み込んだ原文を比較用に保持し、別タブの変更を上書きしないようにします。
const BACKUP_KEY = "lifePlanLocal.backups.v1";
const BACKUP_LIMIT = 10;
let storedText = null;
let recoveryMessage = "";
let applyingSave = false;
let needsMigrationBackup = false;

// 2024年以降のNISA制度で使う固定値を1か所にまとめます。
const NISA_RULES = Object.freeze({
  startYear: 2024,
  annualTsumitateLimit: 1200000,
  annualGrowthLimit: 2400000,
  annualTotalLimit: 3600000,
  lifetimeTotalLimit: 18000000,
  lifetimeGrowthLimit: 12000000
});

// データを安全に複製します。
function cloneData(data) {
  return JSON.parse(JSON.stringify(data));
}

// data.js の初期データをコピーして返します。
function getInitialDataCopy() {
  let initialData = null;

  if (typeof initialLifePlanData === "undefined") {
    initialData = {
      settings: {
        startYear: new Date().getFullYear(),
        endYear: new Date().getFullYear()
      },
      family: [],
      events: [],
      assets: {},
      income: {},
      expenses: {}
    };
  } else {
    initialData = cloneData(initialLifePlanData);
  }

  // 同梱の初期サンプルには住宅ローン以外の負債はありません。
  initialData.assets.otherLiabilities = 0;
  initialData.mortgage = { currentBalance: toNumber(initialData.assets.liabilities) };
  return ensureDataShape(initialData);
}

// localStorage の保存キーを取得します。
function getStorageKey() {
  if (typeof LIFE_PLAN_STORAGE_KEY === "undefined") {
    return "lifePlanLocal.data.v1";
  }

  return LIFE_PLAN_STORAGE_KEY;
}

// 画面の開閉状態は家計データとは別キーに保存します。
function getUiStateStorageKey() {
  return "lifePlanLocal.uiState.v1";
}

// UI状態の初期値を作ります。
function getDefaultUiState() {
  return {
    collapsedSections: {
      dashboard: false,
      calculationSettings: false,
      family: false,
      events: false,
      finance: false,
      history: false,
      nisa: false,
      mortgageSchedule: false,
      dollarInsurance: false,
      chart: false,
      table: false,
      dataManagement: false
    },
    collapsedForms: {
      familyForm: false,
      eventForm: false,
      financeForm: false,
      dollarInsuranceForm: false,
      backupText: true
    },
    tableColumns: {
      familyAges: true,
      income: true,
      regularExpenses: true,
      eventExpenses: true,
      annualBalance: true,
      yearEndAssets: true,
      mortgage: true,
      loanPayments: false,
      netAssets: true,
      dollarInsurance: true
    },
    compactLifePlanTable: false
  };
}

// 古いUI状態に足りない項目があっても安全に補完します。
function ensureUiStateShape(uiState) {
  const defaultState = getDefaultUiState();
  const shapedState = uiState && typeof uiState === "object" && !Array.isArray(uiState) ? uiState : {};

  if (!shapedState.collapsedSections || typeof shapedState.collapsedSections !== "object") {
    shapedState.collapsedSections = {};
  }

  if (!shapedState.collapsedForms || typeof shapedState.collapsedForms !== "object") {
    shapedState.collapsedForms = {};
  }

  if (!shapedState.tableColumns || typeof shapedState.tableColumns !== "object") {
    shapedState.tableColumns = {};
  }

  Object.keys(defaultState.collapsedSections).forEach(function (key) {
    if (typeof shapedState.collapsedSections[key] !== "boolean") {
      shapedState.collapsedSections[key] = defaultState.collapsedSections[key];
    }
  });

  Object.keys(defaultState.collapsedForms).forEach(function (key) {
    if (typeof shapedState.collapsedForms[key] !== "boolean") {
      shapedState.collapsedForms[key] = defaultState.collapsedForms[key];
    }
  });

  Object.keys(defaultState.tableColumns).forEach(function (key) {
    if (typeof shapedState.tableColumns[key] !== "boolean") {
      shapedState.tableColumns[key] = defaultState.tableColumns[key];
    }
  });

  if (typeof shapedState.compactLifePlanTable !== "boolean") {
    shapedState.compactLifePlanTable = defaultState.compactLifePlanTable;
  }

  return shapedState;
}

// localStorage からUI状態を読み込みます。
function loadUiState() {
  try {
    const savedUiState = localStorage.getItem(getUiStateStorageKey());

    if (!savedUiState) {
      return getDefaultUiState();
    }

    return ensureUiStateShape(JSON.parse(savedUiState));
  } catch (error) {
    console.warn("UI状態の読み込みに失敗しました。", error);
    return getDefaultUiState();
  }
}

// UI状態を保存します。失敗しても家計データ本体には影響させません。
function saveUiState() {
  try {
    localStorage.setItem(getUiStateStorageKey(), JSON.stringify(getUiState()));
  } catch (error) {
    console.warn("UI状態の保存に失敗しました。", error);
  }
}

// 現在のUI状態を取得します。
function getUiState() {
  if (!lifePlanUiState) {
    lifePlanUiState = loadUiState();
  }

  return ensureUiStateShape(lifePlanUiState);
}

// セクションの折りたたみ状態を取得します。
function isSectionCollapsed(sectionKey) {
  return Boolean(getUiState().collapsedSections[sectionKey]);
}

// フォームの折りたたみ状態を取得します。
function isFormCollapsed(formKey) {
  return Boolean(getUiState().collapsedForms[formKey]);
}

// セクションの折りたたみ状態を変更します。
function setSectionCollapsed(sectionKey, isCollapsed) {
  getUiState().collapsedSections[sectionKey] = Boolean(isCollapsed);
  saveUiState();
}

// フォームの折りたたみ状態を変更します。
function setFormCollapsed(formKey, isCollapsed) {
  getUiState().collapsedForms[formKey] = Boolean(isCollapsed);
  saveUiState();
}

// ライフプラン表の列表示設定を取得します。
function getTableColumnSettings() {
  return getUiState().tableColumns;
}

// 指定した列グループを表示するかどうかを返します。
function isTableColumnVisible(columnKey) {
  return getTableColumnSettings()[columnKey] !== false;
}

// ライフプラン表の列表示を切り替えます。
function setTableColumnVisibility(columnKey, isVisible) {
  getTableColumnSettings()[columnKey] = Boolean(isVisible);
  saveUiState();
}

// ライフプラン表のコンパクト表示状態を取得します。
function isCompactLifePlanTable() {
  return Boolean(getUiState().compactLifePlanTable);
}

// ライフプラン表のコンパクト表示状態を保存します。
function setCompactLifePlanTable(isCompact) {
  getUiState().compactLifePlanTable = Boolean(isCompact);
  saveUiState();
}

// 金額内訳の1行を安全な形に整えます。
function createFinanceItem(id, name, amount, memo) {
  return {
    id: id,
    name: name,
    amount: toNumber(amount),
    memo: memo || ""
  };
}

// 保存済みの内訳配列を安全な形に整え、なければ移行用の初期行を使います。
function normalizeFinanceItems(items, fallbackItems, withSchedule = false) {
  const sourceItems = Array.isArray(items) ? items : fallbackItems;

  return (Array.isArray(sourceItems) ? sourceItems : [])
    .map(function (item, index) {
      if (!item || typeof item !== "object") {
        return null;
      }

      const normalized = createFinanceItem(
        item.id || createId("finance_item"),
        item.name || `項目${index + 1}`,
        item.amount,
        item.memo || ""
      );
      if (withSchedule && item.schedule) normalized.schedule = cloneData(item.schedule);
      return normalized;
    })
    .filter(Boolean);
}

// 金額内訳の合計を計算します。
function sumFinanceItems(items) {
  return (Array.isArray(items) ? items : []).reduce(function (total, item) {
    return total + toNumber(item && item.amount);
  }, 0);
}

// 指定名の内訳金額を取得します。
function getFinanceItemAmountByName(items, name) {
  const matchedItem = (Array.isArray(items) ? items : []).find(function (item) {
    return item && item.name === name;
  });

  return matchedItem ? toNumber(matchedItem.amount) : 0;
}

// 現金預金の旧データを口座別内訳へ移行します。
function getDefaultCashAccounts(assets) {
  return [
    createFinanceItem(
      "cash-legacy",
      "現金預金",
      hasValue(assets && assets.cash) ? assets.cash : 0,
      hasValue(assets && assets.cash) ? "旧データから移行" : ""
    )
  ];
}

// 投資資産の旧データを内訳へ移行します。
function getDefaultInvestmentItems(assets) {
  return [
    createFinanceItem("investment-japan-stock", "日本株式", 0, ""),
    createFinanceItem("investment-us-stock", "米国株式", 0, ""),
    createFinanceItem(
      "investment-fund",
      "投資信託",
      hasValue(assets && assets.investments) ? assets.investments : 0,
      hasValue(assets && assets.investments) ? "旧データの投資資産から移行" : ""
    )
  ];
}

// 毎月支出の旧データを項目別内訳へ移行します。
function getDefaultMonthlyExpenseItems(expenses) {
  return [
    createFinanceItem("monthly-mortgage", "住宅ローン", expenses && expenses.mortgageMonthly, ""),
    createFinanceItem("monthly-food", "食費", expenses && expenses.livingMonthly, hasValue(expenses && expenses.livingMonthly) ? "旧データの生活費から移行" : ""),
    createFinanceItem("monthly-communication", "通信費", 0, ""),
    createFinanceItem("monthly-utilities", "光熱費", 0, ""),
    createFinanceItem("monthly-insurance", "保険", expenses && expenses.insuranceMonthly, ""),
    createFinanceItem("monthly-education", "教育費", expenses && expenses.educationMonthly, ""),
    createFinanceItem("monthly-car", "車関連", expenses && expenses.carMonthly, ""),
    createFinanceItem(
      "monthly-other-fixed",
      "その他固定費",
      hasValue(expenses && expenses.otherFixedMonthly)
        ? expenses.otherFixedMonthly
        : hasValue(expenses && expenses.otherMonthly)
          ? expenses.otherMonthly
          : 0,
      ""
    )
  ];
}

// 毎年支出の初期項目を作ります。
function getDefaultAnnualExpenseItems() {
  return [
    createFinanceItem("annual-property-tax", "固都税", 0, ""),
    createFinanceItem("annual-car-tax", "自動車税", 0, "")
  ];
}

// 現金預金合計を取得します。
function calculateCashTotal(data) {
  const assets = data && data.assets ? data.assets : {};
  return Array.isArray(assets.cashAccounts) ? sumFinanceItems(assets.cashAccounts) : toNumber(assets.cash);
}

// 投資資産合計を取得します。
function calculateInvestmentTotal(data) {
  const assets = data && data.assets ? data.assets : {};
  return Array.isArray(assets.investmentItems) ? sumFinanceItems(assets.investmentItems) : toNumber(assets.investments);
}

// 毎月支出合計を取得します。
function calculateMonthlyExpenseTotal(data) {
  const expenses = data && data.expenses ? data.expenses : {};

  if (Array.isArray(expenses.monthlyItems)) {
    return sumFinanceItems(expenses.monthlyItems);
  }

  return (
    toNumber(expenses.livingMonthly) +
    toNumber(expenses.mortgageMonthly) +
    toNumber(expenses.insuranceMonthly) +
    toNumber(expenses.educationMonthly) +
    toNumber(expenses.carMonthly) +
    toNumber(expenses.otherFixedMonthly)
  );
}

// 毎年支出合計を取得します。
function calculateAnnualExpenseItemTotal(data) {
  const expenses = data && data.expenses ? data.expenses : {};
  return Array.isArray(expenses.annualItems) ? sumFinanceItems(expenses.annualItems) : 0;
}

// 内訳合計と旧フィールドを同期し、古い処理やJSONとの互換性を保ちます。
function syncLegacyFinanceFields(data) {
  if (!data || typeof data !== "object") {
    return data;
  }

  const assets = data.assets || {};
  const expenses = data.expenses || {};

  assets.cash = calculateCashTotal(data);
  assets.investments = calculateInvestmentTotal(data);
  expenses.mortgageMonthly = getFinanceItemAmountByName(expenses.monthlyItems, "住宅ローン");
  expenses.livingMonthly =
    getFinanceItemAmountByName(expenses.monthlyItems, "食費") +
    getFinanceItemAmountByName(expenses.monthlyItems, "通信費") +
    getFinanceItemAmountByName(expenses.monthlyItems, "光熱費");
  expenses.insuranceMonthly = getFinanceItemAmountByName(expenses.monthlyItems, "保険");
  expenses.educationMonthly = getFinanceItemAmountByName(expenses.monthlyItems, "教育費");
  expenses.carMonthly = getFinanceItemAmountByName(expenses.monthlyItems, "車関連");
  expenses.otherFixedMonthly = getFinanceItemAmountByName(expenses.monthlyItems, "その他固定費");

  data.assets = assets;
  data.expenses = expenses;
  return data;
}

// NISAの金額入力を0円以上の整数へそろえます。
function normalizeNisaAmount(value) {
  const amount = Math.trunc(toNumber(value));
  return amount >= 0 ? amount : 0;
}

// 家族設定からNISA管理枠の初期対象者を探します。
function findDefaultNisaFamilyMemberId(family, memberIndex) {
  const members = Array.isArray(family) ? family : [];
  const relationshipPattern = memberIndex === 0
    ? /^本人$/
    : /^(配偶者|妻|夫)$/;
  const matchedMember = members.find(function (member) {
    return relationshipPattern.test(String(member && member.relationship || "").trim());
  });

  return matchedMember && matchedMember.id ? matchedMember.id : "";
}

// NISA年次記録を保存可能な形へ整えます。
function normalizeNisaRecord(record, memberIndex, recordIndex) {
  const source = record && typeof record === "object" ? record : {};
  const year = Math.trunc(toNumber(source.year));

  return {
    id: hasValue(source.id)
      ? String(source.id)
      : `nisa-record-${memberIndex + 1}-${year || recordIndex + 1}`,
    year: year,
    tsumitatePurchaseAmount: normalizeNisaAmount(source.tsumitatePurchaseAmount),
    growthPurchaseAmount: normalizeNisaAmount(source.growthPurchaseAmount),
    tsumitateSoldBookValue: normalizeNisaAmount(source.tsumitateSoldBookValue),
    growthSoldBookValue: normalizeNisaAmount(source.growthSoldBookValue),
    memo: hasValue(source.memo) ? String(source.memo) : ""
  };
}

// 同一年の重複を除き、NISA年次記録を年順にそろえます。
function normalizeNisaRecords(records, memberIndex) {
  const normalizedRecords = [];
  const usedYears = new Set();

  (Array.isArray(records) ? records : [])
    .map(function (record, recordIndex) {
      return normalizeNisaRecord(record, memberIndex, recordIndex);
    })
    .filter(function (record) {
      return record.year >= NISA_RULES.startYear;
    })
    .sort(function (firstRecord, secondRecord) {
      return firstRecord.year - secondRecord.year;
    })
    .forEach(function (record) {
      if (!usedYears.has(record.year)) {
        usedYears.add(record.year);
        normalizedRecords.push(record);
      }
    });

  return normalizedRecords;
}

// 1人分のNISA管理データを補完します。
function normalizeNisaMember(member, memberIndex, family) {
  const source = member && typeof member === "object" ? member : {};
  const fallbackName = memberIndex === 0 ? "本人" : "配偶者";
  const defaultFamilyMemberId = findDefaultNisaFamilyMemberId(family, memberIndex);

  return {
    id: hasValue(source.id) ? String(source.id) : `nisa-member-${memberIndex + 1}`,
    familyMemberId: "familyMemberId" in source ? (source.familyMemberId || "") : defaultFamilyMemberId,
    fallbackName: hasValue(source.fallbackName) ? String(source.fallbackName) : fallbackName,
    records: normalizeNisaRecords(source.records, memberIndex)
  };
}

// 旧データへ本人・配偶者の2人分のNISA管理構造を安全に追加します。
function ensureNisaManagementShape(data) {
  const family = Array.isArray(data && data.family) ? data.family : [];
  const source = data && data.nisaManagement && typeof data.nisaManagement === "object"
    ? data.nisaManagement
    : {};
  const sourceMembers = Array.isArray(source.members) ? source.members : [];
  const members = [0, 1].map(function (memberIndex) {
    return normalizeNisaMember(sourceMembers[memberIndex], memberIndex, family);
  });

  // 初回自動選択でも同じ家族を2枠へ割り当てません。
  if (
    members[0].familyMemberId &&
    members[0].familyMemberId === members[1].familyMemberId
  ) {
    members[1].familyMemberId = "";
  }

  data.nisaManagement = {
    startYear: NISA_RULES.startYear,
    members: members
  };

  return data;
}

// 古い保存データに足りない項目を補完します。
function ensureDataShape(data) {
  const shapedData = data && typeof data === "object" && !Array.isArray(data) ? data : {};

  if (!shapedData.settings || typeof shapedData.settings !== "object") {
    shapedData.settings = {
      startYear: 2026,
      endYear: 2056
    };
  }

  shapedData.settings.startYear = hasValue(shapedData.settings.startYear)
    ? Math.trunc(toNumber(shapedData.settings.startYear))
    : 2026;
  shapedData.settings.endYear = hasValue(shapedData.settings.endYear)
    ? Math.trunc(toNumber(shapedData.settings.endYear))
    : 2056;

  if (!shapedData.settings.startYear) {
    shapedData.settings.startYear = 2026;
  }

  if (!shapedData.settings.endYear || shapedData.settings.endYear < shapedData.settings.startYear) {
    shapedData.settings.endYear = shapedData.settings.startYear;
  }

  shapedData.settings.baseYear = hasValue(shapedData.settings.baseYear)
    ? Math.trunc(toNumber(shapedData.settings.baseYear))
    : shapedData.settings.startYear;

  if (!shapedData.settings.baseYear) {
    shapedData.settings.baseYear = shapedData.settings.startYear;
  }

  if (!hasValue(shapedData.settings.memo)) {
    shapedData.settings.memo = "";
  }

  if (!Array.isArray(shapedData.family)) {
    shapedData.family = [];
  }

  if (!Array.isArray(shapedData.events)) {
    shapedData.events = [];
  }

  if (!shapedData.assets || typeof shapedData.assets !== "object") {
    shapedData.assets = {};
  }

  if (!shapedData.income || typeof shapedData.income !== "object") {
    shapedData.income = {};
  }

  if (!shapedData.expenses || typeof shapedData.expenses !== "object") {
    shapedData.expenses = {};
  }

  if (!shapedData.mortgage || typeof shapedData.mortgage !== "object") {
    shapedData.mortgage = {};
  }

  shapedData.assets.cashAccounts = normalizeFinanceItems(
    shapedData.assets.cashAccounts,
    getDefaultCashAccounts(shapedData.assets)
  );
  shapedData.assets.investmentItems = normalizeFinanceItems(
    shapedData.assets.investmentItems,
    getDefaultInvestmentItems(shapedData.assets)
  );
  shapedData.expenses.monthlyItems = normalizeFinanceItems(
    shapedData.expenses.monthlyItems,
    getDefaultMonthlyExpenseItems(shapedData.expenses)
  );
  shapedData.expenses.annualItems = normalizeFinanceItems(
    shapedData.expenses.annualItems,
    getDefaultAnnualExpenseItems(), true
  );
  syncLegacyFinanceFields(shapedData);

  if (!hasValue(shapedData.mortgage.currentBalance)) {
    // 内訳未確認の旧負債は従来の扱いを継続。未入力の借入を新規に作らない。
    shapedData.mortgage.currentBalance = hasValue(shapedData.assets.otherLiabilities)
      ? 0 : toNumber(shapedData.assets.liabilities);
  }
  if (hasValue(shapedData.assets.otherLiabilities)) {
    shapedData.assets.liabilities = calculateLiabilities(shapedData);
  }

  if (!hasValue(shapedData.mortgage.annualInterestRate)) {
    shapedData.mortgage.annualInterestRate = 0.97;
  }

  if (!hasValue(shapedData.mortgage.monthlyPayment)) {
    shapedData.mortgage.monthlyPayment = hasValue(shapedData.expenses.mortgageMonthly)
      ? toNumber(shapedData.expenses.mortgageMonthly)
      : 0;
  }

  if (!shapedData.dollarInsurance || typeof shapedData.dollarInsurance !== "object") {
    shapedData.dollarInsurance = {};
  }

  if (typeof shapedData.dollarInsurance.enabled !== "boolean") {
    shapedData.dollarInsurance.enabled = true;
  }

  if (!hasValue(shapedData.dollarInsurance.policyName)) {
    shapedData.dollarInsurance.policyName = "米国ドル建終身保険";
  }

  if (!hasValue(shapedData.dollarInsurance.targetFamilyMemberId)) {
    shapedData.dollarInsurance.targetFamilyMemberId = "";
  }

  if (!hasValue(shapedData.dollarInsurance.exchangeRate)) {
    shapedData.dollarInsurance.exchangeRate = 150;
  } else {
    shapedData.dollarInsurance.exchangeRate = toNumber(shapedData.dollarInsurance.exchangeRate);
  }

  if (!hasValue(shapedData.dollarInsurance.memo)) {
    shapedData.dollarInsurance.memo = "";
  }

  if (!hasValue(shapedData.dollarInsurance.scheduleText)) {
    shapedData.dollarInsurance.scheduleText = "";
  }

  if (Array.isArray(shapedData.dollarInsurance.schedule)) {
    shapedData.dollarInsurance.schedule = normalizeDollarInsuranceSchedule(shapedData.dollarInsurance.schedule);
  } else {
    shapedData.dollarInsurance.schedule = [];
  }

  if (shapedData.dollarInsurance.schedule.length === 0 && shapedData.dollarInsurance.scheduleText) {
    shapedData.dollarInsurance.schedule = parseDollarInsuranceScheduleText(shapedData.dollarInsurance.scheduleText);
  }

  restoreMissingRates(shapedData.dollarInsurance);
  ensureNisaManagementShape(shapedData);
  shapedData.balanceSnapshots ??= [];
  const loan = shapedData.mortgage;
  loan.expenseMode ??= "manual";
  loan.linkedItemId ??= "";
  loan.paymentDay ??= 27;
  loan.interestRounding ??= "legacy";
  loan.rateChanges ??= [];
  loan.prepayments ??= [];
  return shapedData;
}

// id から DOM 要素を安全に取得します。
function getElement(id) {
  try {
    return document.getElementById(id);
  } catch (error) {
    console.warn(`要素の取得に失敗しました: ${id}`, error);
    return null;
  }
}

// 要素の中身を空にします。
function clearElement(element) {
  if (!element) {
    return;
  }

  element.innerHTML = "";
}

// テキストを持つ DOM 要素を作ります。
function createTextElement(tagName, className, text) {
  const element = document.createElement(tagName);

  if (className) {
    element.className = className;
  }

  element.textContent = text;
  return element;
}

// 折りたたみ対象の主要セクション定義です。
function getCollapsibleSectionConfigs() {
  return [
    { key: "dashboard", sectionId: "dashboard-section", headingId: "dashboard-heading" },
    { key: "calculationSettings", sectionId: "calculation-settings-section", headingId: "calculation-settings-heading" },
    { key: "family", sectionId: "family-section", headingId: "family-heading" },
    { key: "events", sectionId: "event-section", headingId: "event-heading" },
    { key: "finance", sectionId: "finance-section", headingId: "finance-heading" },
    { key: "history", sectionId: "history-section", headingId: "history-heading" },
    { key: "nisa", sectionId: "nisa-section", headingId: "nisa-heading" },
    { key: "mortgageSchedule", sectionId: "mortgage-schedule-section", headingId: "mortgage-schedule-heading" },
    { key: "dollarInsurance", sectionId: "dollar-insurance-section", headingId: "dollar-insurance-heading" },
    { key: "chart", sectionId: "asset-chart-section", headingId: "asset-chart-heading" },
    { key: "table", sectionId: "life-plan-section", headingId: "life-plan-heading" },
    { key: "dataManagement", sectionId: "data-management-section", headingId: "data-management-heading" }
  ];
}

// フォーム折りたたみボタンの表示設定です。
function getFormPanelConfig(formKey) {
  const configs = {
    familyForm: {
      buttonId: "family-form-toggle-button",
      panelId: "family-form-panel",
      openLabel: "入力欄を開く",
      closeLabel: "入力欄を閉じる"
    },
    eventForm: {
      buttonId: "event-form-toggle-button",
      panelId: "event-form-panel",
      openLabel: "入力欄を開く",
      closeLabel: "入力欄を閉じる"
    },
    financeForm: {
      buttonId: "finance-form-toggle-button",
      panelId: "finance-form-panel",
      openLabel: "入力欄を開く",
      closeLabel: "入力欄を閉じる"
    },
    dollarInsuranceForm: {
      buttonId: "dollar-insurance-form-toggle-button",
      panelId: "dollar-insurance-form-panel",
      openLabel: "終身保険入力欄を開く",
      closeLabel: "終身保険入力欄を閉じる"
    },
    backupText: {
      buttonId: "backup-text-toggle-button",
      panelId: "backup-text-panel",
      openLabel: "バックアップ文字列欄を開く",
      closeLabel: "バックアップ文字列欄を閉じる"
    }
  };

  return configs[formKey] || null;
}

// セクションの開閉状態を反映します。
function applySectionState(config) {
  const section = getElement(config.sectionId);
  const content = getElement(`${config.sectionId}-content`);
  const toggleButton = getElement(`${config.sectionId}-toggle-button`);
  const isCollapsed = isSectionCollapsed(config.key);

  if (!section || !content || !toggleButton) {
    return;
  }

  section.classList.toggle("is-collapsed", isCollapsed);
  content.hidden = isCollapsed;
  toggleButton.textContent = isCollapsed ? "開く" : "閉じる";
  toggleButton.setAttribute("aria-expanded", String(!isCollapsed));
  toggleButton.setAttribute("aria-controls", content.id);
}

// セクションの開閉ボタンと中身ラッパーを用意します。
function setupCollapsibleSections() {
  getCollapsibleSectionConfigs().forEach(function (config) {
    const section = getElement(config.sectionId);
    const heading = getElement(config.headingId);

    if (!section || !heading) {
      return;
    }

    let header = getElement(`${config.sectionId}-collapsible-header`);
    let content = getElement(`${config.sectionId}-content`);
    let toggleButton = getElement(`${config.sectionId}-toggle-button`);

    if (!header) {
      header = document.createElement("div");
      header.id = `${config.sectionId}-collapsible-header`;
      header.className = "collapsible-header";
      section.insertBefore(header, heading);
      header.appendChild(heading);
    }

    if (!toggleButton) {
      toggleButton = document.createElement("button");
      toggleButton.type = "button";
      toggleButton.id = `${config.sectionId}-toggle-button`;
      toggleButton.className = "section-toggle-button";
      header.appendChild(toggleButton);
    }

    toggleButton.onclick = function () {
      setSectionCollapsed(config.key, !isSectionCollapsed(config.key));
      applySectionState(config);
    };

    if (!content) {
      content = document.createElement("div");
      content.id = `${config.sectionId}-content`;
      content.className = "collapsible-content";
      section.appendChild(content);

      Array.prototype.slice.call(section.childNodes).forEach(function (node) {
        if (node !== header && node !== content) {
          content.appendChild(node);
        }
      });
    }

    applySectionState(config);
  });
}

// フォームパネルの開閉状態を画面に反映します。
function applyFormPanelState(formKey) {
  const config = getFormPanelConfig(formKey);

  if (!config) {
    return;
  }

  const panel = getElement(config.panelId);
  const toggleButton = getElement(config.buttonId);
  const isCollapsed = isFormCollapsed(formKey);

  if (!panel || !toggleButton) {
    return;
  }

  panel.hidden = isCollapsed;
  panel.classList.toggle("is-collapsed", isCollapsed);
  toggleButton.textContent = isCollapsed ? config.openLabel : config.closeLabel;
  toggleButton.setAttribute("aria-expanded", String(!isCollapsed));
  toggleButton.setAttribute("aria-controls", config.panelId);
}

// フォームパネルの開閉を切り替えます。
function toggleFormPanel(formKey) {
  setFormCollapsed(formKey, !isFormCollapsed(formKey));
  applyFormPanelState(formKey);
}

// フォームパネルを開きます。
function openFormPanel(formKey) {
  setFormCollapsed(formKey, false);
  applyFormPanelState(formKey);
}

// フォームの前に開閉ボタンを置き、入力欄本体をパネル化します。
function createFormPanel(container, formKey) {
  const config = getFormPanelConfig(formKey);
  const toggleButton = document.createElement("button");
  const panel = document.createElement("div");

  toggleButton.type = "button";
  toggleButton.id = config.buttonId;
  toggleButton.className = "form-toggle-button secondary-button";
  toggleButton.addEventListener("click", function () {
    toggleFormPanel(formKey);
  });

  panel.id = config.panelId;
  panel.className = "form-panel";

  container.appendChild(toggleButton);
  container.appendChild(panel);
  applyFormPanelState(formKey);
  return panel;
}

// negative クラスの付け外しをまとめます。
function setNegativeClass(element, isNegative) {
  if (!element || !element.classList) {
    return;
  }

  if (isNegative) {
    element.classList.add("negative");
  } else {
    element.classList.remove("negative");
  }
}

// id を指定してテキストを更新します。
function setElementText(id, text, isNegative) {
  const element = getElement(id);

  if (!element) {
    return;
  }

  element.textContent = text;
  setNegativeClass(element, Boolean(isNegative));
}

// ダッシュボード内のカード配置先を取得します。
function getDashboardGrid() {
  const dashboardSection = getElement("dashboard-section");

  if (!dashboardSection || typeof dashboardSection.querySelector !== "function") {
    return null;
  }

  return dashboardSection.querySelector(".dashboard-grid");
}

// ダッシュボードに後から追加するカードを用意します。
function ensureDashboardCard(valueId, label) {
  if (getElement(valueId)) {
    return;
  }

  const dashboardGrid = getDashboardGrid();

  if (!dashboardGrid) {
    return;
  }

  const card = document.createElement("article");
  const title = document.createElement("h3");
  const value = document.createElement("p");

  card.className = "dashboard-card";
  title.textContent = label;
  value.id = valueId;
  value.textContent = "-";

  card.appendChild(title);
  card.appendChild(value);
  dashboardGrid.appendChild(card);
}

// 未確定のフォームはDOMごと保持し、金額の入力途中や追加・削除した明細も失わないようにします。
function getDrafts() {
  return Array.from(document.querySelectorAll("[data-unsaved]"));
}

function updateDraftNotice() {
  const drafts = getDrafts();
  const notice = getElement("draft-notice");
  if (notice) {
    const names = [...new Set(drafts.map(form => form.dataset.unsaved))];
    notice.textContent = names.length ? "未保存：" + names.join("、") + "。各欄で保存・追加・更新してください。" : "";
  }
}

function markDraft(form) {
  if (!form) return;
  const status = getElement("app-message");
  if (status?.classList.contains("message-success")) status.textContent = "";
  form.dataset.unsaved = form.closest("section").querySelector("h2").textContent;
  if (form.id === "finance-form") {
    getElement("finance-error").textContent = "";
  }
  if (form.id === "finance-form" || form.id === "snapshot-form") updateFinanceItemTotals();
  updateDraftNotice();
}

function trackDraft(event) {
  const form = event.target.closest("form, .nisa-member-selector");
  if (form) markDraft(form);
}

function confirmEditSwitch(formId) {
  const form = getElement(formId);
  return !form?.dataset.unsaved || confirm("この入力欄の未保存の内容を破棄して編集を切り替えますか？");
}

function restoreDrafts(drafts) {
  for (const draft of drafts) {
    const fresh = getElement(draft.id);
    if (!fresh || fresh === draft) continue;
    // 家族の追加・改名だけは新しい選択肢を反映し、選択中のIDを維持します。
    for (const select of draft.querySelectorAll("select")) {
      if (select.id === "loan-linked-item" || select.id === "loan-expense-mode" || select.id === "loan-interest-rounding") continue;
      const updated = getElement(select.id);
      if (!updated) continue;
      const selected = select.value;
      const oldOption = select.selectedOptions[0];
      select.replaceChildren(...updated.options);
      if (oldOption && !Array.from(select.options).some(option => option.value === selected)) {
        select.appendChild(oldOption);
      }
      select.value = selected;
    }
    const box = fresh.closest("details");
    if (box && draft.closest("details")?.open) box.open = true;
    fresh.replaceWith(draft);
    if (draft.classList.contains("nisa-record-form")) updateNisaEditorTitle(draft);
    if (draft.id === "finance-form") {
      const memo = getElement("snapshot-memo");
      if (memo.value === memo.dataset.original) {
        memo.value = lifePlanData.balanceSnapshots.find(row => row.baseDate === getInputValue("balance-date"))?.memo ?? "";
        memo.dataset.original = memo.value;
      }
      updateFinanceItemTotals();
    }
  }
  updateDraftNotice();
}

function refreshNisaForms(skipId) {
  const drafts = getDrafts().filter(draft => draft.id !== skipId);
  renderNisaSection();
  restoreDrafts(drafts);
}

// 初回起動と破損を区別します。旧形式の原文は、次の書き込み前まで変更しません。
function loadData() {
  try {
    storedText = localStorage.getItem(getStorageKey());
    if (storedText === null) return getInitialDataCopy();
    const original = parsePlanJson(storedText);
    const prepared = preparePlan(original);
    needsMigrationBackup = JSON.stringify(original) !== JSON.stringify(prepared.data);
    return prepared.data;
  } catch (error) {
    recoveryMessage = storedText === null
      ? "保存領域を読み取れません。ブラウザの権限を確認して再読み込みしてください。"
      : "保存データを開けません。原文を取り出し、正常な履歴かJSONから復元してください。" + error.message;
    return null;
  }
}

// 履歴の破損を「履歴なし」と扱うと過去の正常データまで消えるため、上書きを停止します。
function readBackups() {
  const raw = localStorage.getItem(BACKUP_KEY);
  if (raw === null) return [];
  const entries = JSON.parse(raw);
  requireValid(Array.isArray(entries) && entries.every(entry =>
    entry && typeof entry.reason === "string" && Number.isFinite(Date.parse(entry.savedAt)) &&
    entry.data && typeof entry.data === "object" && !Array.isArray(entry.data)),
    "バックアップ履歴を読み取れません");
  return entries;
}

function checkCurrentVersion() {
  requireValid(localStorage.getItem(getStorageKey()) === storedText,
    "別のタブで家計データが変更されました。入力を控えてから再読み込みしてください。");
}

// 現在の正常な原文を退避します。退避できなければ家計データに書き込みません。
function backupCurrent(reason) {
  if (storedText === null || recoveryMessage) return;
  const data = parsePlanJson(storedText);
  const contents = JSON.stringify(data);
  const history = readBackups();
  if (history.length && JSON.stringify(history[0].data) === contents) return;
  const updated = history.filter(entry => JSON.stringify(entry.data) !== contents);
  updated.unshift({
    savedAt: new Date().toISOString(),
    reason: (needsMigrationBackup ? "旧形式の移行前・" : "") + reason,
    data
  });
  checkCurrentVersion();
  localStorage.setItem(BACKUP_KEY, JSON.stringify(updated.slice(0, BACKUP_LIMIT)));
}

function reportSaveError(error) {
  const reason = error.name === "QuotaExceededError" ? "容量不足です。JSONを端末に退避し、空き容量を確認してください。"
    : error.name === "SecurityError" ? "保存権限を確認してください。"
    : error instanceof SyntaxError ? "JSONの形式を確認してください。"
    : error.message;
  showMessage("保存を中止しました。" + reason, "error");
}

// 保存先を再確認し、退避と書き込みに成功した後だけ画面と編集状態を切り替えます。
function commitPlan(prepared, reason, message, options = {}) {
  const { replace = false, formId = "" } = options;
  const previous = {
    data: lifePlanData, results: lifePlanResults, raw: storedText, recovery: recoveryMessage,
    family: editingFamilyId, event: editingEventId, nisa: { ...editingNisaRecordIds }
  };
  const drafts = getDrafts();
  let written = false;
  let nextText;
  try {
    requireValid(!recoveryMessage || (replace && storedText !== null), "復旧モード中は通常保存できません");
    nextText = JSON.stringify(prepared.data);
    checkCurrentVersion();
    if (nextText !== storedText) {
      backupCurrent(reason);
      checkCurrentVersion();
      localStorage.setItem(getStorageKey(), nextText);
      written = true;
    }
    applyingSave = true;
    lifePlanData = prepared.data;
    storedText = nextText;
    recoveryMessage = "";
    if (replace || formId === "family-form") editingFamilyId = null;
    if (replace || formId === "event-form") editingEventId = null;
    if (replace) editingNisaRecordIds = {};
    if (options.nisaMemberId) delete editingNisaRecordIds[options.nisaMemberId];
    renderAll(prepared.results);
    restoreDrafts(replace ? [] : drafts.filter(draft => draft.id !== formId));
    needsMigrationBackup = false;
    showMessage(message, "success");
    return true;
  } catch (error) {
    if (applyingSave) {
      lifePlanData = previous.data;
      lifePlanResults = previous.results;
      storedText = previous.raw;
      recoveryMessage = previous.recovery;
      editingFamilyId = previous.family;
      editingEventId = previous.event;
      editingNisaRecordIds = previous.nisa;
      try {
        // 別タブが既に更新していれば、ロールバックでその変更を壊さない。
        if (written && localStorage.getItem(getStorageKey()) === nextText) {
          if (storedText === null) localStorage.removeItem(getStorageKey());
          else localStorage.setItem(getStorageKey(), storedText);
        }
      } catch {
        recoveryMessage = "保存状態を復旧できませんでした。再読み込みし、バックアップ履歴を確認してください。";
      }
      applyingSave = false;
      try {
        if (recoveryMessage) renderRecovery();
        else renderAll(previous.results);
        restoreDrafts(drafts);
      } catch {
        showMessage("反映に失敗しました。再読み込みしてバックアップを確認してください。", "error");
        return false;
      }
    }
    reportSaveError(error);
    return false;
  } finally {
    applyingSave = false;
  }
}

// 全フォームが共通の確定処理を使い、失敗時は入力中のDOMを残します。
function saveChange(reason, message, change, options = {}) {
  try {
    requireValid(!recoveryMessage && lifePlanData, "データ管理から復元してください");
    const candidate = cloneData(lifePlanData);
    change(candidate);
    return commitPlan(preparePlan(candidate), reason, message, options);
  } catch (error) {
    reportSaveError(error);
    return false;
  }
}

function saveData() {
  if (getDrafts().length) {
    showMessage("未保存の入力があります。各入力欄の保存・追加・更新を先に行ってください。", "error");
    return false;
  }
  return saveChange("確定データの保存前", "確定済みデータを保存しました", () => {});
}

function replacePlan(input, reason, message) {
  try {
    const prepared = preparePlan(input);
    const data = prepared.data;
    const summary = [
      reason + "を実行しますか？",
      data.settings.startYear + "〜" + data.settings.endYear + "年、家族" + data.family.length +
        "人、イベント" + data.events.length + "件",
      "総資産 " + formatYen(calculateTotalAssets(data)) + "、NISA " +
        data.nisaManagement.members.reduce((sum, member) => sum + member.records.length, 0) + "件",
      "資産履歴 " + data.balanceSnapshots.length + "件、繰上返済 " + data.mortgage.prepayments.length + "件",
      hasValue(data.assets.otherLiabilities) ? "" : "旧負債の内訳は資産設定で確認してください。",
      getDrafts().length ? "未保存の入力も破棄されます。" : "",
      recoveryMessage ? "元の破損データは置き換わります。原文を取り出してから復元してください。"
        : "現在の家計データを置き換えます。"
    ].filter(Boolean).join("\n");
    if (!confirm(summary)) {
      showMessage(reason + "をキャンセルしました", "success");
      return false;
    }
    return commitPlan(prepared, reason + "前", message, { replace: true });
  } catch (error) {
    reportSaveError(error);
    return false;
  }
}

function resetData() {
  if (!recoveryMessage) replacePlan(getInitialDataCopy(), "初期化", "初期データに戻しました");
}

// 画面下部のメッセージ欄に結果を表示します。
function showMessage(message, type) {
  const messageArea = getElement("app-message");

  if (!messageArea) {
    return;
  }

  if (messageTimerId) {
    clearTimeout(messageTimerId);
  }

  messageArea.textContent = message;
  messageArea.classList.remove("message-success", "message-error");

  if (type === "success") {
    messageArea.classList.add("message-success");
  }

  if (type === "error") {
    messageArea.classList.add("message-error");
  }

  messageTimerId = setTimeout(function () {
    messageArea.textContent = "";
    messageArea.classList.remove("message-success", "message-error");
  }, 4000);
}

// 値を数値に変換し、変換できない場合は 0 にします。
function toNumber(value) {
  const numberValue = Number(value);
  return Number.isNaN(numberValue) ? 0 : numberValue;
}

// 金額をカンマ区切りの円表示にします。
function formatYen(value) {
  return `${toNumber(value).toLocaleString("ja-JP")}円`;
}

// コンパクト表示用に円を万円単位へ短縮します。
function formatCompactYen(value) {
  const numberValue = toNumber(value);
  const absoluteValue = Math.abs(numberValue);

  if (numberValue === 0) {
    return "0";
  }

  if (absoluteValue >= 10000) {
    const compactValue = Math.round(numberValue / 10000);
    return `${compactValue.toLocaleString("ja-JP")}万円`;
  }

  return `${numberValue.toLocaleString("ja-JP")}円`;
}

// ライフプラン表用に通常表示とコンパクト表示を切り替えます。
function formatYenForTable(value) {
  return isCompactLifePlanTable() ? formatCompactYen(value) : formatYen(value);
}

// 米ドル金額を読みやすく表示します。
function formatUsd(value) {
  return `${toNumber(value).toLocaleString("ja-JP", {
    maximumFractionDigits: 2
  })} USD`;
}

// ライフプラン表用のUSD表示です。
function formatUsdForTable(value) {
  return isCompactLifePlanTable()
    ? Math.round(toNumber(value)).toLocaleString("ja-JP")
    : formatUsd(value);
}

// 生年月日文字列の先頭4桁から生年を取得します。
function getBirthYear(birthDate) {
  const birthYear = Number(String(birthDate || "").slice(0, 4));
  return Number.isNaN(birthYear) ? null : birthYear;
}

// 指定年時点の年齢を簡易計算します。
function calculateAgeInYear(birthDate, year) {
  const birthYear = getBirthYear(birthDate);

  if (birthYear === null) {
    return null;
  }

  return toNumber(year) - birthYear;
}

// null、undefined、空文字以外を入力ありとして扱います。
function hasValue(value) {
  return value !== null && value !== undefined && value !== "";
}

// 桁区切りと列区切りを推測しません。引用符の中のカンマと二重引用符だけを展開します。
function splitDollarInsuranceCsvLine(line) {
  const separator = line.includes("\t") ? "\t" : ",";
  const fields = [];
  let field = "";
  let quoted = false;
  let closed = false;
  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (quoted) {
      if (char !== '"') field += char;
      else if (line[i + 1] === '"') { field += '"'; i++; }
      else { quoted = false; closed = true; }
    } else if (char === separator) {
      fields.push(field.trim());
      field = "";
      closed = false;
    } else if (char === '"') {
      requireValid(!field.trim() && !closed, "引用符の位置が不正です");
      quoted = true;
    } else {
      requireValid(!closed || !char.trim(), "引用符の後に不正な文字があります");
      field += char;
    }
  }
  requireValid(!quoted, "引用符が閉じていません");
  fields.push(field.trim());
  requireValid(fields.length === 8, "8列必要です。桁区切りのある金額は引用符で囲むか、タブ区切りにしてください");
  return fields;
}

function insuranceNumber(text, column) {
  if (!text) {
    requireValid(column > 2, "保険年度と年齢は必須です");
    return column === 6 ? null : 0;
  }
  const cleaned = column === 6 ? text.replace(/[%％]$/, "").trim()
    : column <= 2 ? text.replace(column === 1 ? /年$/ : /歳$/, "").trim()
    : text.replace(/^(?:USD|米ドル|USドル|[$￥])\s*|\s*(?:USD|米ドル|USドル|円)$/gi, "");
  requireValid(/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(cleaned),
    column + "列目の数値が不正です");
  return Number(cleaned.replace(/,/g, ""));
}

// TSV末尾の空列も保持し、不正行が1行でもあれば取り込み全体を中止します。
function parseDollarInsuranceScheduleText(scheduleText) {
  const rows = [];
  let first = true;
  String(scheduleText || "").split(/\r\n?|\n/).forEach((line, index) => {
    if (!line.trim()) return;
    try {
      const fields = splitDollarInsuranceCsvLine(line);
      if (first && /^(保険年度|年度|policy\s*year)$/i.test(fields[0]) && /^(年齢|age)$/i.test(fields[1])) {
        first = false;
        return;
      }
      first = false;
      const values = fields.slice(0, 7).map((text, i) => insuranceNumber(text, i + 1));
      rows.push({
        policyYear: values[0], age: values[1], cumulativePremiumUsd: values[2],
        deathBenefitUsd: values[3], cashValueUsd: values[4], returnRate: values[5],
        reducedPaidUpInsuranceUsd: values[6], elapsedPeriod: fields[7]
      });
    } catch (error) {
      throw new Error("保険CSV " + (index + 1) + "行目：" + error.message);
    }
  });
  requireValid(!scheduleText.trim() || rows.length, "保険のデータ行がありません");
  validateInsuranceRows(rows);
  return rows;
}

// 旧版で0に変換された空欄は、原文と金額が一致して空欄と確認できる場合だけ戻します。
function restoreMissingRates(policy) {
  if (!policy.scheduleText || !policy.schedule.some(row => row.returnRate === 0)) return;
  let parsed;
  try {
    parsed = parseDollarInsuranceScheduleText(policy.scheduleText);
  } catch {
    return; // 旧形式の原文が曖昧な場合、既存の解析済み配列を優先します。
  }
  const byAge = new Map(parsed.map(row => [row.age, row]));
  for (const row of policy.schedule) {
    const source = byAge.get(row.age);
    if (source && source.policyYear === row.policyYear && source.returnRate === null &&
        source.cashValueUsd === row.cashValueUsd && source.cumulativePremiumUsd === row.cumulativePremiumUsd &&
        row.returnRate === 0) row.returnRate = null;
  }
}

// JSONから読み込んだ解約返戻金配列を安全な形に整えます。
function normalizeDollarInsuranceSchedule(schedule) {
  return (Array.isArray(schedule) ? schedule : [])
    .map(function (row) {
      if (!row || typeof row !== "object") {
        return null;
      }

      return {
        policyYear: Math.trunc(toNumber(row.policyYear)),
        age: Math.trunc(toNumber(row.age)),
        cumulativePremiumUsd: toNumber(row.cumulativePremiumUsd),
        deathBenefitUsd: toNumber(row.deathBenefitUsd),
        cashValueUsd: toNumber(row.cashValueUsd),
        returnRate: hasValue(row.returnRate) ? toNumber(row.returnRate) : null,
        reducedPaidUpInsuranceUsd: toNumber(row.reducedPaidUpInsuranceUsd),
        elapsedPeriod: String(row.elapsedPeriod || "")
      };
    })
    .filter(row => row && row.policyYear > 0 && row.age >= 0);
}

// 対象者の年齢に一致するドル建終身保険の行を探します。
function findDollarInsuranceRowByAge(data, age) {
  const insurance = data && data.dollarInsurance ? data.dollarInsurance : {};
  const schedule = Array.isArray(insurance.schedule) ? insurance.schedule : [];
  const targetAge = Math.trunc(toNumber(age));

  return schedule.find(function (row) {
    return Math.trunc(toNumber(row.age)) === targetAge;
  }) || null;
}

// 指定年のライフプラン表用に、ドル建終身保険の参考額を取得します。
function getDollarInsuranceReferenceForYear(data, year) {
  const insurance = data && data.dollarInsurance ? data.dollarInsurance : {};
  const family = Array.isArray(data && data.family) ? data.family : [];
  const targetFamily = family.find(function (member) {
    return member.id === insurance.targetFamilyMemberId;
  });

  if (!insurance.enabled || !targetFamily) {
    return {
      dollarInsuranceCumulativePremiumUsd: 0,
      dollarInsuranceCumulativePremiumJpy: 0,
      dollarInsuranceCashValueUsd: 0,
      dollarInsuranceCashValueJpy: 0,
      dollarInsuranceReturnRate: null
    };
  }

  const targetAge = calculateAgeInYear(targetFamily.birthDate, year);
  const matchedRow = targetAge === null ? null : findDollarInsuranceRowByAge(data, targetAge);
  const cumulativePremiumUsd = matchedRow ? toNumber(matchedRow.cumulativePremiumUsd) : 0;
  const cashValueUsd = matchedRow ? toNumber(matchedRow.cashValueUsd) : 0;
  const exchangeRate = toNumber(insurance.exchangeRate);

  return {
    dollarInsuranceCumulativePremiumUsd: cumulativePremiumUsd,
    dollarInsuranceCumulativePremiumJpy: cumulativePremiumUsd * exchangeRate,
    dollarInsuranceCashValueUsd: cashValueUsd,
    dollarInsuranceCashValueJpy: cashValueUsd * exchangeRate,
    dollarInsuranceReturnRate: matchedRow ? getDollarInsuranceDisplayReturnRate(matchedRow) : null
  };
}

// イベントが発生する年を計算します。
function getEventYear(event, data) {
  if (hasValue(event.scheduledYear)) {
    return toNumber(event.scheduledYear);
  }

  if (hasValue(event.targetAge) && event.targetFamilyId) {
    const family = Array.isArray(data.family) ? data.family : [];
    const targetFamily = family.find(function (member) {
      return member.id === event.targetFamilyId;
    });

    if (!targetFamily) {
      return null;
    }

    const birthYear = getBirthYear(targetFamily.birthDate);

    if (birthYear === null) {
      return null;
    }

    return birthYear + toNumber(event.targetAge);
  }

  return null;
}

// 現在総資産を計算します。
function calculateTotalAssets(data) {
  const assets = data.assets || {};

  // 保険解約返戻金は参考情報として保持し、総資産には含めません。
  return (
    calculateCashTotal(data) +
    calculateInvestmentTotal(data) +
    toNumber(assets.otherAssets)
  );
}

// otherLiabilities がない旧形式は、利用者が内訳を確定するまで旧合計をそのまま使います。
function calculateLiabilities(data) {
  const assets = data.assets || {};
  return hasValue(assets.otherLiabilities)
    ? toNumber(data.mortgage?.currentBalance) + assets.otherLiabilities
    : toNumber(assets.liabilities);
}

function calculateNetAssets(data) {
  return calculateTotalAssets(data) - calculateLiabilities(data);
}

// 年間収入を計算します。
function calculateAnnualIncome(data, year) {
  const income = data.income || {};
  const baseIncome =
    toNumber(income.salary) +
    toNumber(income.bonus) +
    toNumber(income.allowance) +
    toNumber(income.otherIncome);

  // 今後ここで年ごとの収入増減を反映します。
  return baseIncome;
}

// 通常の年間支出を計算します。
function calculateAnnualRegularExpenses(data, loanYear, year = data.settings.baseYear, remainder = null) {
  const partial = data.settings.baseDate && year === data.settings.baseYear;
  const budget = partial ? (remainder || remainingCashFlow(data)).expenses
    : annualBudget(data);
  if (data.mortgage?.expenseMode !== "auto") return budget;
  const schedule = loanYear || calculateMortgageSchedule(data).find(row => row.year === year);
  return budget + (schedule?.mortgageAnnualPayment ?? 0);
}

// 1人分のNISA枠を年順に計算します。DOMには依存しません。
function calculateNisaMemberSchedule(memberRecords, rules) {
  const appliedRules = rules || NISA_RULES;
  const records = normalizeNisaRecords(memberRecords, 0);
  let tsumitateBookValue = 0;
  let growthBookValue = 0;

  return records.map(function (record) {
    const startTsumitateBookValue = tsumitateBookValue;
    const startGrowthBookValue = growthBookValue;
    const startTotalBookValue = startTsumitateBookValue + startGrowthBookValue;
    const purchaseTotal =
      record.tsumitatePurchaseAmount +
      record.growthPurchaseAmount;
    const soldBookValueTotal =
      record.tsumitateSoldBookValue +
      record.growthSoldBookValue;
    const endTsumitateBookValue =
      startTsumitateBookValue +
      record.tsumitatePurchaseAmount -
      record.tsumitateSoldBookValue;
    const endGrowthBookValue =
      startGrowthBookValue +
      record.growthPurchaseAmount -
      record.growthSoldBookValue;
    const endTotalBookValue = endTsumitateBookValue + endGrowthBookValue;

    tsumitateBookValue = endTsumitateBookValue;
    growthBookValue = endGrowthBookValue;

    return {
      id: record.id,
      year: record.year,
      memo: record.memo,
      tsumitatePurchaseAmount: record.tsumitatePurchaseAmount,
      growthPurchaseAmount: record.growthPurchaseAmount,
      purchaseTotal: purchaseTotal,
      tsumitateSoldBookValue: record.tsumitateSoldBookValue,
      growthSoldBookValue: record.growthSoldBookValue,
      soldBookValueTotal: soldBookValueTotal,
      startTsumitateBookValue: startTsumitateBookValue,
      startGrowthBookValue: startGrowthBookValue,
      startTotalBookValue: startTotalBookValue,
      annualTsumitateRemaining: appliedRules.annualTsumitateLimit - record.tsumitatePurchaseAmount,
      annualGrowthRemaining: appliedRules.annualGrowthLimit - record.growthPurchaseAmount,
      annualTotalRemaining: appliedRules.annualTotalLimit - purchaseTotal,
      lifetimeTotalRemainingAtStart: appliedRules.lifetimeTotalLimit - startTotalBookValue,
      lifetimeGrowthRemainingAtStart: appliedRules.lifetimeGrowthLimit - startGrowthBookValue,
      endTsumitateBookValue: endTsumitateBookValue,
      endGrowthBookValue: endGrowthBookValue,
      endTotalBookValue: endTotalBookValue,
      nextYearRestorationAmount: soldBookValueTotal,
      nextYearLifetimeTotalRemaining: appliedRules.lifetimeTotalLimit - endTotalBookValue,
      nextYearLifetimeGrowthRemaining: appliedRules.lifetimeGrowthLimit - endGrowthBookValue
    };
  });
}

// NISA年次記録全体を順に検証し、過去年の編集も後続年へ反映します。
function validateNisaMemberRecords(memberRecords, rules) {
  const appliedRules = rules || NISA_RULES;
  const records = Array.isArray(memberRecords) ? memberRecords.slice() : [];
  const usedYears = new Set();
  let startTsumitateBookValue = 0;
  let startGrowthBookValue = 0;

  records.sort(function (firstRecord, secondRecord) {
    return toNumber(firstRecord && firstRecord.year) - toNumber(secondRecord && secondRecord.year);
  });

  for (let index = 0; index < records.length; index += 1) {
    const record = records[index] || {};
    const year = toNumber(record.year);
    const amounts = [
      toNumber(record.tsumitatePurchaseAmount),
      toNumber(record.growthPurchaseAmount),
      toNumber(record.tsumitateSoldBookValue),
      toNumber(record.growthSoldBookValue)
    ];

    if (!Number.isInteger(year) || year < appliedRules.startYear) {
      return {
        isValid: false,
        message: `年は${appliedRules.startYear}年以降の整数で入力してください`
      };
    }

    if (usedYears.has(year)) {
      return {
        isValid: false,
        message: `${year}年の記録はすでにあります`
      };
    }
    usedYears.add(year);

    if (amounts.some(function (amount) {
      return !Number.isInteger(amount) || amount < 0;
    })) {
      return {
        isValid: false,
        message: `${year}年の金額は0円以上の整数で入力してください`
      };
    }

    const tsumitatePurchaseAmount = amounts[0];
    const growthPurchaseAmount = amounts[1];
    const tsumitateSoldBookValue = amounts[2];
    const growthSoldBookValue = amounts[3];
    const purchaseTotal = tsumitatePurchaseAmount + growthPurchaseAmount;
    const startTotalBookValue = startTsumitateBookValue + startGrowthBookValue;
    const lifetimeTotalRemainingAtStart =
      appliedRules.lifetimeTotalLimit - startTotalBookValue;
    const lifetimeGrowthRemainingAtStart =
      appliedRules.lifetimeGrowthLimit - startGrowthBookValue;

    if (tsumitatePurchaseAmount > appliedRules.annualTsumitateLimit) {
      return {
        isValid: false,
        message: `${year}年のつみたて買付額は年間120万円以下にしてください`
      };
    }

    if (growthPurchaseAmount > appliedRules.annualGrowthLimit) {
      return {
        isValid: false,
        message: `${year}年の成長買付額は年間240万円以下にしてください`
      };
    }

    if (purchaseTotal > appliedRules.annualTotalLimit) {
      return {
        isValid: false,
        message: `${year}年の買付合計は年間360万円以下にしてください`
      };
    }

    if (purchaseTotal > lifetimeTotalRemainingAtStart) {
      return {
        isValid: false,
        message: `${year}年の買付合計が年初の生涯総枠残りを超えています`
      };
    }

    if (growthPurchaseAmount > lifetimeGrowthRemainingAtStart) {
      return {
        isValid: false,
        message: `${year}年の成長買付額が年初の成長投資枠残りを超えています`
      };
    }

    if (
      tsumitateSoldBookValue >
      startTsumitateBookValue + tsumitatePurchaseAmount
    ) {
      return {
        isValid: false,
        message: `${year}年のつみたて売却簿価が保有簿価を超えています`
      };
    }

    if (
      growthSoldBookValue >
      startGrowthBookValue + growthPurchaseAmount
    ) {
      return {
        isValid: false,
        message: `${year}年の成長売却簿価が保有簿価を超えています`
      };
    }

    startTsumitateBookValue =
      startTsumitateBookValue +
      tsumitatePurchaseAmount -
      tsumitateSoldBookValue;
    startGrowthBookValue =
      startGrowthBookValue +
      growthPurchaseAmount -
      growthSoldBookValue;

    if (startTsumitateBookValue < 0 || startGrowthBookValue < 0) {
      return {
        isValid: false,
        message: `${year}年末のNISA簿価残高がマイナスになります`
      };
    }
  }

  return {
    isValid: true,
    message: "",
    schedule: calculateNisaMemberSchedule(records, appliedRules)
  };
}

// 住宅ローン残高の年ごとの概算推移を計算します。
function calculateMortgageSchedule(data) {
  return data?.settings ? projectMortgage(data).years : [];
}

// 年ごとのライフプラン結果を計算します。
function calculateLifePlan(data, loanYears) {
  if (!data || !data.settings) {
    return [];
  }

  const startYear = Math.trunc(toNumber(data.settings.startYear));
  const endYear = Math.trunc(toNumber(data.settings.endYear));
  const baseYear = Math.trunc(toNumber(data.settings.baseYear)) || startYear;
  const projectionStartYear = Math.min(baseYear, startYear);

  if (!startYear || !endYear || endYear < startYear) {
    return [];
  }

  const family = Array.isArray(data.family) ? data.family : [];
  const events = Array.isArray(data.events) ? data.events : [];
  const mortgageSchedule = loanYears || calculateMortgageSchedule(data);
  const remainder = data.settings.baseDate ? remainingCashFlow(data) : null;
  const results = [];
  let startAssets = calculateTotalAssets(data);

  for (let year = projectionStartYear; year <= endYear; year += 1) {
    const familyAges = family.map(function (member) {
      return {
        id: member.id,
        name: member.name,
        age: calculateAgeInYear(member.birthDate, year)
      };
    });

    const partial = year === baseYear ? remainder : null;
    const yearEvents = partial ? partial.events : events.filter(event =>
      getEventYear(event, data) === year && isPendingEvent(event, year, data.settings.baseDate));
    const eventExpenseTotal = sumFinanceItems(yearEvents);
    const mortgageInfo = mortgageSchedule[year - projectionStartYear];
    const annualIncome = partial ? partial.income : calculateAnnualIncome(data, year);
    const regularExpenses = calculateAnnualRegularExpenses(data, mortgageInfo, year, partial);
    // 通常返済は通常支出内。繰上返済はここだけで控除する。
    const totalExpenses = regularExpenses + eventExpenseTotal + mortgageInfo.mortgagePrepayment;
    const annualBalance = annualIncome - totalExpenses;
    const endAssets = startAssets + annualBalance;
    const dollarInsuranceReference = getDollarInsuranceReferenceForYear(data, year);

    if (year >= startYear) {
      results.push({
        year: year,
        // 参考計画は内訳表示にのみ使用。未確認の影響は翌年以降の繰越にも残る。
        provisional: Boolean(remainder?.checks.length),
        remaining: partial,
        annualPlan: partial ? annualReference(data, mortgageInfo) : null,
        familyAges: familyAges,
        events: yearEvents.map(function (event) {
          return cloneData(event);
        }),
        eventExpenseTotal: eventExpenseTotal,
        annualIncome: annualIncome,
        regularExpenses: regularExpenses,
        totalExpenses: totalExpenses,
        annualBalance: annualBalance,
        startAssets: startAssets,
        endAssets: endAssets,
        mortgageStartBalance: mortgageInfo.mortgageStartBalance,
        mortgageEndBalance: mortgageInfo.mortgageEndBalance,
        mortgageAnnualPrincipal: mortgageInfo.mortgageAnnualPrincipal,
        mortgageAnnualInterest: mortgageInfo.mortgageAnnualInterest,
        mortgageAnnualPayment: mortgageInfo.mortgageAnnualPayment,
        mortgagePrepayment: mortgageInfo.mortgagePrepayment,
        estimatedNetAssets: endAssets - mortgageInfo.mortgageEndBalance - toNumber(data.assets?.otherLiabilities),
        dollarInsuranceCumulativePremiumUsd: dollarInsuranceReference.dollarInsuranceCumulativePremiumUsd,
        dollarInsuranceCumulativePremiumJpy: dollarInsuranceReference.dollarInsuranceCumulativePremiumJpy,
        dollarInsuranceCashValueUsd: dollarInsuranceReference.dollarInsuranceCashValueUsd,
        dollarInsuranceCashValueJpy: dollarInsuranceReference.dollarInsuranceCashValueJpy,
        dollarInsuranceReturnRate: dollarInsuranceReference.dollarInsuranceReturnRate
      });
    }

    startAssets = endAssets;
  }

  return results;
}

// ダッシュボードの数値を表示します。
function renderDashboard() {
  if (!lifePlanData) {
    return;
  }

  const totalAssets = calculateTotalAssets(lifePlanData);
  const netAssets = calculateNetAssets(lifePlanData);
  const finalResult = lifePlanResults[lifePlanResults.length - 1];
  const finalAssets = finalResult ? finalResult.endAssets : 0;
  const currentMortgageBalance = toNumber(lifePlanData.mortgage && lifePlanData.mortgage.currentBalance);
  const finalMortgageBalance = finalResult ? finalResult.mortgageEndBalance : 0;
  const finalEstimatedNetAssets = finalResult ? finalResult.estimatedNetAssets : 0;
  const projection = projectMortgage(lifePlanData, { extend: true });
  const firstNegativeResult = lifePlanResults.find(function (result) {
    return toNumber(result.endAssets) < 0;
  });
  const events = Array.isArray(lifePlanData.events) ? lifePlanData.events : [];
  const largeEventCount = events.filter(function (event) {
    return !event.excluded && toNumber(event.amount) >= 1000000;
  }).length;

  setElementText("dashboard-total-assets", formatYen(totalAssets), totalAssets < 0);
  setElementText("dashboard-net-assets", formatYen(netAssets), netAssets < 0);
  setElementText("dashboard-final-assets", formatYen(finalAssets), finalAssets < 0);
  setElementText(
    "dashboard-negative-year",
    firstNegativeResult ? `${firstNegativeResult.year}年` : "なし",
    Boolean(firstNegativeResult)
  );
  setElementText("dashboard-large-events", `${largeEventCount}件`, false);

  ensureDashboardCard("dashboard-current-mortgage-balance", "現在住宅ローン残高");
  ensureDashboardCard("dashboard-final-mortgage-balance", "最終年の住宅ローン残高");
  ensureDashboardCard("dashboard-mortgage-payoff-year", "住宅ローン完済予定年");
  ensureDashboardCard("dashboard-final-net-assets", "最終年の純資産見込み");
  setElementText("dashboard-current-mortgage-balance", formatYen(currentMortgageBalance), false);
  setElementText("dashboard-final-mortgage-balance", formatYen(finalMortgageBalance), false);
  setElementText("dashboard-mortgage-payoff-year", payoffLabel(projection), false);
  setElementText("dashboard-final-net-assets", formatYen(finalEstimatedNetAssets), finalEstimatedNetAssets < 0);
  showProvisionalNotice(getDashboardGrid(), finalResult);
}

// 家族一覧をカード形式で表示します。
function renderFamilyList() {
  const familyList = getElement("family-list");

  if (!familyList || !lifePlanData) {
    return;
  }

  clearElement(familyList);

  const family = Array.isArray(lifePlanData.family) ? lifePlanData.family : [];
  const startYear = toNumber(lifePlanData.settings && lifePlanData.settings.startYear);

  if (family.length === 0) {
    familyList.appendChild(createTextElement("p", "list-meta", "家族データはありません。"));
    return;
  }

  family.forEach(function (member) {
    const card = document.createElement("article");
    const buttonRow = document.createElement("div");
    const editButton = document.createElement("button");
    const deleteButton = document.createElement("button");
    const age = calculateAgeInYear(member.birthDate, startYear);

    card.className = "list-card";
    card.appendChild(createTextElement("h3", "list-title", member.name || "名前未設定"));
    card.appendChild(
      createTextElement(
        "p",
        "list-meta",
        `続柄: ${member.relationship || "-"} / 生年月日: ${member.birthDate || "-"} / ${startYear}年時点: ${
          age === null ? "不明" : `${age}歳`
        }`
      )
    );
    card.appendChild(createTextElement("p", "list-memo", `メモ: ${member.memo || "-"}`));

    buttonRow.className = "button-row";
    editButton.type = "button";
    editButton.className = "secondary-button";
    editButton.textContent = "編集";
    editButton.addEventListener("click", function () {
      startEditFamily(member.id);
    });
    deleteButton.type = "button";
    deleteButton.className = "danger-button";
    deleteButton.textContent = "削除";
    deleteButton.addEventListener("click", function () {
      handleDeleteFamily(member.id);
    });
    buttonRow.appendChild(editButton);
    buttonRow.appendChild(deleteButton);
    card.appendChild(buttonRow);

    familyList.appendChild(card);
  });
}

// 家族の編集モードを開始します。
function startEditFamily(familyId) {
  const family = Array.isArray(lifePlanData && lifePlanData.family) ? lifePlanData.family : [];
  const targetFamily = family.find(function (member) {
    return member.id === familyId;
  });

  if (!targetFamily) {
    showMessage("編集する家族が見つかりません", "error");
    return;
  }

  if (!confirmEditSwitch("family-form")) return;
  editingFamilyId = familyId;
  openFormPanel("familyForm");
  renderFamilyForm();
  updateDraftNotice();

  const formArea = getElement("family-form-area");

  if (formArea && typeof formArea.scrollIntoView === "function") {
    formArea.scrollIntoView({
      behavior: "smooth",
      block: "start"
    });
  }

  showMessage("家族情報を編集できます", "success");
}

// 家族編集をキャンセルします。
function cancelEditFamily() {
  editingFamilyId = null;
  renderFamilyForm();
  updateDraftNotice();
  showMessage("家族編集をキャンセルしました", "success");
}

// 指定されたIDの家族を削除します。
function handleDeleteFamily(familyId) {
  const family = Array.isArray(lifePlanData && lifePlanData.family) ? lifePlanData.family : [];
  const events = Array.isArray(lifePlanData && lifePlanData.events) ? lifePlanData.events : [];
  const targetFamily = family.find(function (member) {
    return member.id === familyId;
  });
  const relatedEvents = events.filter(function (lifeEvent) {
    return lifeEvent.targetFamilyId === familyId;
  });

  if (!targetFamily) {
    showMessage("削除する家族が見つかりません", "error");
    return;
  }

  const links = [];
  if (relatedEvents.length) links.push("イベント（" + relatedEvents.map(item => item.name).join("、") + "）");
  if (lifePlanData.nisaManagement.members.some(member => member.familyMemberId === familyId)) links.push("NISA対象者");
  if (lifePlanData.dollarInsurance.targetFamilyMemberId === familyId) links.push("ドル建終身保険対象者");
  if (links.length) {
    showMessage("削除できません。先に関連先を変更してください：" + links.join("、"), "error");
    return;
  }

  const confirmMessage = targetFamily.name ? `${targetFamily.name}を削除しますか？` : "この家族を削除しますか？";
  const shouldDelete = confirm(confirmMessage);

  if (!shouldDelete) {
    return;
  }

  saveChange("家族の削除前", "家族を削除しました", data => {
    data.family = data.family.filter(member => member.id !== familyId);
  }, { formId: editingFamilyId === familyId ? "family-form" : "" });
}

// イベント一覧をカード形式で表示します。
function renderEventList() {
  const eventList = getElement("event-list");

  if (!eventList || !lifePlanData) {
    return;
  }

  clearElement(eventList);

  const events = Array.isArray(lifePlanData.events) ? lifePlanData.events : [];
  const family = Array.isArray(lifePlanData.family) ? lifePlanData.family : [];

  if (events.length === 0) {
    eventList.appendChild(createTextElement("p", "list-meta", "イベントデータはありません。"));
    return;
  }

  events.forEach(function (event, index) {
    const card = document.createElement("article");
    const buttonRow = document.createElement("div");
    const moveUpButton = document.createElement("button");
    const moveDownButton = document.createElement("button");
    const editButton = document.createElement("button");
    const deleteButton = document.createElement("button");
    const eventYear = getEventYear(event, lifePlanData);
    const targetFamily = family.find(function (member) {
      return member.id === event.targetFamilyId;
    });
    const targetName = event.targetFamilyId ? (targetFamily ? targetFamily.name : "不明") : "家族全体";

    card.className = "list-card";
    card.appendChild(createTextElement("h3", "list-title", event.name || "イベント名未設定"));
    card.appendChild(
      createTextElement(
        "p",
        "list-meta",
        `カテゴリ: ${event.category || "-"} / 発生年: ${eventYear === null ? "未定" : `${eventYear}年`} / 金額: ${formatYen(
          event.amount
        )} / 対象者: ${targetName}`
      )
    );
    const status = eventStatus(event, eventYear, lifePlanData.settings.baseDate);
    const dateLabel = event.scheduledMonth ? event.scheduledMonth + "月" +
      (event.scheduledDay ? event.scheduledDay + "日" : "") + " · " : "";
    card.appendChild(createTextElement("p", status === "要確認" ? "review-note" : "list-meta", dateLabel + status));
    card.appendChild(createTextElement("p", "list-memo", `メモ: ${event.memo || "-"}`));

    buttonRow.className = "button-row event-action-row";
    moveUpButton.type = "button";
    moveUpButton.className = "secondary-button small-button event-action-button";
    moveUpButton.textContent = "上へ";
    moveUpButton.disabled = index === 0;
    moveUpButton.addEventListener("click", function () {
      moveEvent(event.id, "up");
    });
    moveDownButton.type = "button";
    moveDownButton.className = "secondary-button small-button event-action-button";
    moveDownButton.textContent = "下へ";
    moveDownButton.disabled = index === events.length - 1;
    moveDownButton.addEventListener("click", function () {
      moveEvent(event.id, "down");
    });
    editButton.type = "button";
    editButton.className = "secondary-button small-button event-action-button";
    editButton.textContent = "編集";
    editButton.addEventListener("click", function () {
      startEditEvent(event.id);
    });
    deleteButton.type = "button";
    deleteButton.className = "danger-button small-button event-action-button";
    deleteButton.textContent = "削除";
    deleteButton.addEventListener("click", function () {
      handleDeleteEvent(event.id);
    });
    buttonRow.appendChild(moveUpButton);
    buttonRow.appendChild(moveDownButton);
    buttonRow.appendChild(editButton);
    buttonRow.appendChild(deleteButton);
    card.appendChild(buttonRow);

    eventList.appendChild(card);
  });
}

// 指定されたIDのイベントを削除します。
function handleDeleteEvent(eventId) {
  const events = Array.isArray(lifePlanData && lifePlanData.events) ? lifePlanData.events : [];
  const targetEvent = events.find(function (event) {
    return event.id === eventId;
  });

  if (!targetEvent) {
    showMessage("削除するイベントが見つかりません", "error");
    return;
  }

  const confirmMessage = targetEvent.name ? `${targetEvent.name}を削除しますか？` : "このイベントを削除しますか？";
  const shouldDelete = confirm(confirmMessage);

  if (!shouldDelete) {
    return;
  }

  saveChange("イベントの削除前", "イベントを削除しました", data => {
    data.events = data.events.filter(item => item.id !== eventId);
  }, { formId: editingEventId === eventId ? "event-form" : "" });
}

// イベント一覧の表示順を上下に入れ替えます。
function moveEvent(eventId, direction) {
  const events = Array.isArray(lifePlanData && lifePlanData.events) ? lifePlanData.events : [];
  const currentIndex = events.findIndex(function (event) {
    return event.id === eventId;
  });
  const moveOffset = direction === "up" ? -1 : direction === "down" ? 1 : 0;
  const nextIndex = currentIndex + moveOffset;

  if (currentIndex < 0 || moveOffset === 0 || nextIndex < 0 || nextIndex >= events.length) {
    return;
  }

  saveChange("イベントの並べ替え前", "イベントの順番を変更しました", data => {
    const list = data.events;
    [list[currentIndex], list[nextIndex]] = [list[nextIndex], list[currentIndex]];
  });
}

// イベントの編集モードを開始します。
function startEditEvent(eventId) {
  const events = Array.isArray(lifePlanData && lifePlanData.events) ? lifePlanData.events : [];
  const targetEvent = events.find(function (event) {
    return event.id === eventId;
  });

  if (!targetEvent) {
    showMessage("編集するイベントが見つかりません", "error");
    return;
  }

  if (!confirmEditSwitch("event-form")) return;
  editingEventId = eventId;
  openFormPanel("eventForm");
  renderEventForm();
  updateDraftNotice();

  const formArea = getElement("event-form-area");

  if (formArea && typeof formArea.scrollIntoView === "function") {
    formArea.scrollIntoView({
      behavior: "smooth",
      block: "start"
    });
  }

  showMessage("イベントを編集できます", "success");
}

// イベント編集をキャンセルします。
function cancelEditEvent() {
  editingEventId = null;
  renderEventForm();
  updateDraftNotice();
  showMessage("イベント編集をキャンセルしました", "success");
}

// サマリー表示用のカードを作ります。
function renderSummaryCard(containerId, title, items) {
  const container = getElement(containerId);

  if (!container) {
    return;
  }

  clearElement(container);

  const card = document.createElement("article");
  card.className = "list-card summary-card";
  card.appendChild(createTextElement("h3", "list-title", title));

  items.forEach(function (item) {
    const row = document.createElement("p");
    row.className = `list-meta summary-row${item.emphasis ? " summary-row-primary" : ""}`;
    row.appendChild(createTextElement("span", "summary-row-label", item.label));
    row.appendChild(createTextElement("strong", "summary-row-value", item.value));
    card.appendChild(row);
  });

  container.appendChild(card);
}

// ライフプラン表の列グループ設定です。
function getTableColumnConfig() {
  return [
    { key: "familyAges", label: "家族年齢" },
    { key: "income", label: "収入" },
    { key: "regularExpenses", label: "通常支出" },
    { key: "eventExpenses", label: "イベント支出" },
    { key: "annualBalance", label: "年間収支" },
    { key: "yearEndAssets", label: "年末資産" },
    { key: "mortgage", label: "住宅ローン" },
    { key: "loanPayments", label: "通常返済・元金・繰上返済" },
    { key: "netAssets", label: "純資産" },
    { key: "dollarInsurance", label: "ドル建終身保険" }
  ];
}

// 計算設定セクションを画面に用意します。
function ensureCalculationSettingsSection() {
  let section = getElement("calculation-settings-section");

  if (section) {
    return section;
  }

  section = document.createElement("section");
  section.id = "calculation-settings-section";
  section.setAttribute("aria-labelledby", "calculation-settings-heading");
  section.appendChild(createTextElement("h2", "", "計算設定"));

  const heading = section.querySelector ? section.querySelector("h2") : null;
  if (heading) {
    heading.id = "calculation-settings-heading";
  }

  const formArea = document.createElement("div");
  formArea.id = "calculation-settings-form-area";
  section.appendChild(formArea);

  const mortgageScheduleSection = getElement("mortgage-schedule-section");
  const familySection = getElement("family-section");
  const dashboardSection = getElement("dashboard-section");
  const main = document.querySelector ? document.querySelector("main") : document.body;

  if (mortgageScheduleSection && mortgageScheduleSection.parentNode) {
    mortgageScheduleSection.parentNode.insertBefore(section, mortgageScheduleSection);
  } else if (familySection && familySection.parentNode) {
    familySection.parentNode.insertBefore(section, familySection);
  } else if (dashboardSection && dashboardSection.parentNode) {
    dashboardSection.parentNode.insertBefore(section, dashboardSection.nextSibling);
  } else if (main) {
    main.appendChild(section);
  }

  return section;
}

// ライフプラン表の直前に、表示列設定を置く領域を用意します。
function ensureLifePlanTableSettingsArea() {
  const section = getElement("life-plan-section");

  if (!section) {
    return null;
  }

  let settingsArea = getElement("life-plan-table-settings-area");
  const tableScroll = section.querySelector ? section.querySelector(".table-scroll") : null;
  const content = getElement("life-plan-section-content");
  const parent = tableScroll && tableScroll.parentNode ? tableScroll.parentNode : content || section;

  if (!settingsArea) {
    settingsArea = document.createElement("div");
    settingsArea.id = "life-plan-table-settings-area";
    settingsArea.className = "table-display-settings-area";
  }

  if (tableScroll && settingsArea.nextSibling !== tableScroll) {
    parent.insertBefore(settingsArea, tableScroll);
  } else if (!settingsArea.parentNode) {
    parent.appendChild(settingsArea);
  }

  return settingsArea;
}

// 数値入力欄に最小・最大値を設定します。
function setNumberFieldLimits(field, min, max) {
  const input = field && field.querySelector ? field.querySelector("input") : null;

  if (!input) {
    return;
  }

  if (hasValue(min)) {
    input.min = String(min);
  }

  if (hasValue(max)) {
    input.max = String(max);
  }
}

// 現在資産などの基準年に関する説明文を作ります。
function getBaseYearDescription(settings) {
  const baseYear = toNumber(settings && settings.baseYear);
  if (settings.baseDate) {
    return settings.baseDate + " 終了時点の残高です。基準年の変更は資産の基準日から行います。";
  }
  return `現在資産・収入・支出は ${baseYear}年時点の入力値です。年次更新時は、計算開始年・基準年と入力値を同じ時点に更新してください。`;
}

// 計算設定フォームを表示します。
function renderCalculationSettingsForm() {
  const formArea = getElement("calculation-settings-form-area");

  if (!formArea || !lifePlanData) {
    return;
  }

  clearElement(formArea);

  const settings = lifePlanData.settings || {};
  const form = document.createElement("form");
  const grid = document.createElement("div");
  const buttonRow = document.createElement("div");
  const submitButton = document.createElement("button");
  const startYearField = createNumberField("settings-start-year", "計算開始年", settings.startYear);
  const endYearField = createNumberField("settings-end-year", "計算終了年", settings.endYear);
  const baseYearField = createNumberField("settings-base-year", "現在資産の基準年", settings.baseYear);

  setNumberFieldLimits(startYearField, 1900, 2200);
  setNumberFieldLimits(endYearField, 1900, 2200);
  setNumberFieldLimits(baseYearField, 1900, 2200);
  baseYearField.querySelector("input").readOnly = Boolean(settings.baseDate);

  form.id = "calculation-settings-form";
  form.addEventListener("submit", handleCalculationSettingsSubmit);
  grid.className = "form-grid";
  grid.appendChild(startYearField);
  grid.appendChild(endYearField);
  grid.appendChild(baseYearField);
  grid.appendChild(createTextareaField("settings-memo", "メモ", settings.memo || ""));

  buttonRow.className = "button-row";
  submitButton.type = "submit";
  submitButton.className = "primary-button";
  submitButton.textContent = "計算設定を保存";
  buttonRow.appendChild(submitButton);

  form.appendChild(createTextElement("h3", "list-title", "計算期間と基準年"));
  form.appendChild(createTextElement("p", "list-memo", getBaseYearDescription(settings)));
  form.appendChild(grid);
  form.appendChild(buttonRow);
  formArea.appendChild(form);
}

// 計算設定の入力値をチェックします。
function validateCalculationSettings(startYear, endYear, baseYear) {
  if (![startYear, endYear, baseYear].every(year => Number.isInteger(year) && year >= 1900 && year <= 2200)) {
    return "各年は1900年から2200年までの整数で入力してください";
  }

  if (endYear < startYear) {
    return "計算終了年は計算開始年以上で入力してください";
  }

  if (endYear - startYear + 1 > 80) {
    return "計算期間は最大80年程度までにしてください";
  }

  if (baseYear > startYear) {
    return "現在資産の基準年は計算開始年と同じ、または計算開始年以前にしてください";
  }

  return "";
}

// 計算設定フォームの内容を保存します。
function handleCalculationSettingsSubmit(event) {
  event.preventDefault();

  const startYear = getInputNumber("settings-start-year");
  const endYear = getInputNumber("settings-end-year");
  const baseYear = getInputNumber("settings-base-year");
  const memo = getInputValue("settings-memo");
  const validationMessage = validateCalculationSettings(startYear, endYear, baseYear);

  if (validationMessage) {
    showMessage(validationMessage, "error");
    return;
  }

  saveChange("計算設定の変更前", "計算設定を保存しました", data => {
    Object.assign(data.settings, { startYear, endYear, baseYear, memo });
  }, { formId: "calculation-settings-form" });
}

// ライフプラン表の表示列設定を表示します。
function renderTableDisplaySettings() {
  const settingsArea = ensureLifePlanTableSettingsArea();

  if (!settingsArea) {
    return;
  }

  const existingDisclosure = settingsArea.querySelector
    ? settingsArea.querySelector(".table-settings-disclosure")
    : null;
  const existingOpenState = existingDisclosure ? existingDisclosure.open : null;

  clearElement(settingsArea);

  const disclosure = document.createElement("details");
  const disclosureSummary = document.createElement("summary");
  const card = document.createElement("article");
  const checkboxGrid = document.createElement("div");
  const compactField = createCheckboxField("compact-life-plan-table", "コンパクト表示", isCompactLifePlanTable());
  const compactInput = compactField.querySelector ? compactField.querySelector("input") : null;

  disclosure.className = "table-settings-disclosure";
  disclosure.open = existingOpenState === null
    ? !(typeof window.matchMedia === "function" && window.matchMedia("(max-width: 700px)").matches)
    : existingOpenState;
  disclosureSummary.textContent = "表示列・表示方法";
  card.className = "table-settings-panel";
  checkboxGrid.className = "checkbox-grid table-settings-grid";
  compactField.classList.add("compact-table-toggle");

  getTableColumnConfig().forEach(function (config) {
    const field = createCheckboxField(`table-column-${config.key}`, config.label, isTableColumnVisible(config.key));
    const input = field.querySelector ? field.querySelector("input") : null;

    if (input) {
      input.addEventListener("change", function () {
        setTableColumnVisibility(config.key, input.checked);
        renderLifePlanTable();
      });
    }

    checkboxGrid.appendChild(field);
  });

  if (compactInput) {
    compactInput.addEventListener("change", function () {
      setCompactLifePlanTable(compactInput.checked);
      renderLifePlanTable();
    });
  }

  card.appendChild(compactField);
  card.appendChild(checkboxGrid);
  disclosure.appendChild(disclosureSummary);
  disclosure.appendChild(card);
  settingsArea.appendChild(disclosure);
  const { baseDate } = lifePlanData.settings;
  if (baseDate) {
    const first = lifePlanResults[0];
    if (first?.remaining) settingsArea.append(createTextElement("p", "list-meta", partialYearNote(first)));
    showProvisionalNotice(settingsArea, first);
  }
  settingsArea.appendChild(createTextElement(
    "p",
    "table-scroll-hint",
    "スマホでは横スクロールできます。列表示設定で見たい項目だけ表示できます。"
  ));
}

// 計算設定セクション全体を描画します。
function renderCalculationSettingsSection() {
  ensureCalculationSettingsSection();
  renderCalculationSettingsForm();
}

// 資産・収入・支出のサマリーを表示します。
function renderFinanceSummaries() {
  if (!lifePlanData) {
    return;
  }

  const income = lifePlanData.income || {};
  const monthlyExpenseTotal = monthlyBudget(lifePlanData);
  const auto = lifePlanData.mortgage.expenseMode === "auto";
  const annualExpenseTotal = calculateAnnualExpenseItemTotal(lifePlanData);
  renderAssetComposition(lifePlanData);

  const first = lifePlanResults[0];
  const partial = lifePlanData.settings.baseDate ? first?.remaining || remainingCashFlow(lifePlanData) : null;
  const pending = partial?.checks.length ? "（暫定）" : "";
  renderSummaryCard("income-summary", "収入", [
    ...(partial ? [{ label: "基準年の残り収入" + pending, value: formatYen(partial.income), emphasis: true }] : []),
    {
      label: "年間計画",
      value: formatYen(calculateAnnualIncome(lifePlanData)),
      emphasis: !partial
    },
    { label: "手取り年収", value: formatYen(income.salary) },
    { label: "賞与・手当等", value: formatYen(toNumber(income.bonus) + toNumber(income.allowance) + toNumber(income.otherIncome)) }
  ]);

  renderSummaryCard("expense-summary", "通常支出", [
    { label: partial ? "基準年の残額" + pending : "年間合計",
      value: formatYen(first?.remaining ? first.regularExpenses : calculateAnnualRegularExpenses(lifePlanData)), emphasis: true },
    { label: auto ? "毎月（返済別）" : "毎月合計", value: formatYen(monthlyExpenseTotal) },
    { label: "毎年合計", value: formatYen(annualExpenseTotal) }
  ]);
}

// 数値入力欄を作ります。
function createNumberField(id, label, value, step, min, inputMode) {
  const field = document.createElement("div");
  const labelElement = document.createElement("label");
  const input = document.createElement("input");
  const stepValue = step || "1";

  field.className = "form-field";
  labelElement.htmlFor = id;
  labelElement.textContent = label;
  input.type = "number";
  input.id = id;
  input.name = id;
  input.step = stepValue;
  input.inputMode = inputMode || (String(stepValue).includes(".") ? "decimal" : "numeric");
  if (hasValue(min)) {
    input.min = String(min);
  }
  input.value = toNumber(value);

  field.appendChild(labelElement);
  field.appendChild(input);
  return field;
}

// フォーム内の入力グループを作ります。
function appendFinanceFormGroup(form, title, fields, note) {
  const group = document.createElement("div");
  const grid = document.createElement("div");

  group.className = "list-card finance-settings-card";
  grid.className = "form-grid";
  group.appendChild(createTextElement("h3", "list-title", title));

  fields.forEach(function (field) {
    grid.appendChild(createNumberField(field.id, field.label, field.value, field.step, field.min, field.inputMode));
  });

  group.appendChild(grid);

  if (note) {
    group.appendChild(createTextElement("p", "list-memo", note));
  }

  form.appendChild(group);
}

// 内訳行の入力欄を作ります。
function createFinanceItemInput(type, className, value, label, step) {
  const input = document.createElement(type === "textarea" ? "textarea" : "input");

  if (type !== "textarea") {
    input.type = type;
  }

  input.className = className;
  input.value = type === "number" ? toNumber(value) : value || "";
  input.setAttribute("aria-label", label);
  input.placeholder = label;

  if (type === "number") {
    input.step = step || "1";
    input.inputMode = "numeric";
  }

  return input;
}

// 内訳入力をスマホでも判別しやすいラベル付きフィールドにします。
function createFinanceItemField(type, className, value, label, step) {
  const field = document.createElement("label");
  const labelElement = createTextElement("span", "finance-item-field-label", label);
  const input = createFinanceItemInput(type, className, value, label, step);

  field.className = `finance-item-field finance-item-field-${className.replace("finance-item-", "")}`;
  field.appendChild(labelElement);
  field.appendChild(input);
  return field;
}

// 資産・支出の内訳編集行を追加します。
function appendFinanceItemEditorRow(list, item, prefix) {
  const row = document.createElement("div");
  const deleteButton = document.createElement("button");
  const safeItem = item || createFinanceItem(createId(prefix), "", 0, "");

  row.className = "finance-item-row";
  row.dataset.itemId = safeItem.id || createId(prefix);
  row.appendChild(createFinanceItemField("text", "finance-item-name", safeItem.name, "項目名"));
  row.appendChild(createFinanceItemField("number", "finance-item-amount", safeItem.amount, "金額（円）"));
  row.appendChild(createFinanceItemField("text", "finance-item-memo", safeItem.memo, "メモ"));
  deleteButton.type = "button";
  deleteButton.className = "danger-button finance-item-delete-button";
  deleteButton.textContent = "削除";
  deleteButton.addEventListener("click", function () {
    const form = list.closest("form");
    row.remove();
    markDraft(form);
  });
  row.appendChild(deleteButton);
  if (prefix === "annual") {
    appendScheduleEditor(row, "支払", safeItem.schedule, row.querySelector(".finance-item-amount"));
  }

  list.appendChild(row);
}

// 内訳入力エリアを作ります。
function appendFinanceItemEditorSection(form, options) {
  const group = document.createElement("div");
  const header = document.createElement("div");
  const headingArea = document.createElement("div");
  const list = document.createElement("div");
  const addButton = document.createElement("button");
  const totalText = document.createElement("p");

  group.className = "list-card finance-settings-card finance-item-editor";
  header.className = "finance-item-editor-header";
  headingArea.className = "finance-item-editor-heading";
  list.id = options.listId;
  list.className = "finance-item-list";
  totalText.id = options.totalId;
  totalText.className = "list-meta finance-item-total";

  headingArea.appendChild(createTextElement("h3", "list-title", options.title));
  headingArea.appendChild(totalText);
  header.appendChild(headingArea);
  addButton.type = "button";
  addButton.className = "secondary-button small-button";
  addButton.textContent = "追加";
  addButton.setAttribute("aria-label", options.addButtonText || "項目を追加");
  addButton.title = options.addButtonText || "項目を追加";
  addButton.addEventListener("click", function () {
    appendFinanceItemEditorRow(list, createFinanceItem(createId(options.itemPrefix), "", 0, ""), options.itemPrefix);
    markDraft(form);
  });
  header.appendChild(addButton);

  group.appendChild(header);

  if (options.note) {
    group.appendChild(createTextElement("p", "list-memo", options.note));
  }

  (Array.isArray(options.items) ? options.items : []).forEach(function (item) {
    appendFinanceItemEditorRow(list, item, options.itemPrefix);
  });

  group.appendChild(list);

  if (options.annualizedId) {
    const annualizedText = document.createElement("p");
    annualizedText.id = options.annualizedId;
    annualizedText.className = "list-meta finance-item-total";
    group.appendChild(annualizedText);
  }

  form.appendChild(group);
}

// 内訳入力欄から行データを集めます。
function collectFinanceItems(listId, prefix) {
  const list = getElement(listId);

  if (!list || !list.querySelectorAll) {
    return [];
  }

  return Array.prototype.slice
    .call(list.querySelectorAll(".finance-item-row"))
    .map(function (row) {
      const nameInput = row.querySelector(".finance-item-name");
      const amountInput = row.querySelector(".finance-item-amount");
      const memoInput = row.querySelector(".finance-item-memo");
      const name = String((nameInput && nameInput.value) || "").trim();
      const amount = toNumber(amountInput && amountInput.value);
      const memo = String((memoInput && memoInput.value) || "").trim();

      const schedule = prefix === "annual" ? collectInstallments(row) : [];
      if (!name && amount === 0 && !memo && !schedule.length) return null;
      const item = createFinanceItem(row.dataset.itemId || createId(prefix), name || "未設定項目", amount, memo);
      if (schedule.length) item.schedule = schedule;
      return item;
    })
    .filter(Boolean);
}

// 内訳入力中の合計表示を更新します。
function updateFinanceItemTotals() {
  const cashTotal = sumFinanceItems(collectFinanceItems("finance-cash-accounts-list", "cash"));
  const investmentTotal = sumFinanceItems(collectFinanceItems("finance-investment-items-list", "investment"));
  const monthlyRows = collectFinanceItems("finance-monthly-items-list", "monthly");
  const linkedId = refreshProjectionInputs(monthlyRows);
  const monthlyTotal = sumFinanceItems(monthlyRows.filter(item => item.id !== linkedId));
  const annualTotal = sumFinanceItems(collectFinanceItems("finance-annual-items-list", "annual"));
  const cashElement = getElement("finance-cash-accounts-total");
  const investmentElement = getElement("finance-investment-items-total");
  const monthlyElement = getElement("finance-monthly-items-total");
  const monthlyAnnualizedElement = getElement("finance-monthly-items-annualized-total");
  const annualElement = getElement("finance-annual-items-total");

  if (cashElement) {
    cashElement.textContent = `現金預金合計: ${formatYen(cashTotal)}`;
  }

  if (investmentElement) {
    investmentElement.textContent = `投資資産合計: ${formatYen(investmentTotal)}`;
  }

  if (monthlyElement) {
    monthlyElement.textContent = (getInputValue("loan-expense-mode") === "auto" ? "毎月支出（連動返済別）: " : "毎月支出合計: ") + formatYen(monthlyTotal);
  }

  if (monthlyAnnualizedElement) {
    monthlyAnnualizedElement.textContent = `年間換算: ${formatYen(monthlyTotal * 12)}`;
  }

  if (annualElement) {
    annualElement.textContent = `毎年支出合計: ${formatYen(annualTotal)}`;
  }
  updateFinanceHeadings(cashTotal, investmentTotal, monthlyTotal, annualTotal);
  for (const id of ["history-cash", "history-investment"]) {
    const total = getElement(id + "-total");
    if (total) total.textContent = formatYen(sumFinanceItems(collectFinanceItems(id, "history")));
  }
}

// 指定した input の値を数値として取得します。
function getInputNumber(id) {
  const input = getElement(id);

  if (!input) {
    return 0;
  }

  return toNumber(input.value);
}

// 指定した input や textarea の文字列を取得します。
function getInputValue(id) {
  const input = getElement(id);

  if (!input) {
    return "";
  }

  return String(input.value || "").trim();
}

// 同じミリ秒に追加した内訳にも別々のIDを付けます。
let localIdSequence = 0;
function createId(prefix) {
  return prefix + "_" + Date.now() + "_" + (++localIdSequence);
}

// テキスト入力欄を作ります。
function createTextField(id, label, required, value) {
  const field = document.createElement("div");
  const labelElement = document.createElement("label");
  const input = document.createElement("input");

  field.className = "form-field";
  labelElement.htmlFor = id;
  labelElement.textContent = label;
  input.type = "text";
  input.id = id;
  input.name = id;
  input.required = Boolean(required);
  input.value = value || "";

  field.appendChild(labelElement);
  field.appendChild(input);
  return field;
}

// 日付入力欄を作ります。
function createDateField(id, label, required, value) {
  const field = document.createElement("div");
  const labelElement = document.createElement("label");
  const input = document.createElement("input");

  field.className = "form-field";
  labelElement.htmlFor = id;
  labelElement.textContent = label;
  input.type = "date";
  input.id = id;
  input.name = id;
  input.required = Boolean(required);
  input.value = value || "";

  field.appendChild(labelElement);
  field.appendChild(input);
  return field;
}

// イベント用の数値入力欄を作ります。
function createEventNumberField(id, label, required, placeholder, value) {
  const field = createNumberField(id, label, value);
  const input = field.querySelector ? field.querySelector("input") : null;

  if (input) {
    input.required = Boolean(required);
    input.placeholder = placeholder || "";
    input.value = hasValue(value) ? toNumber(value) : "";
  }

  return field;
}

// 選択欄を作ります。
function createSelectField(id, label, options, selectedValue) {
  const field = document.createElement("div");
  const labelElement = document.createElement("label");
  const select = document.createElement("select");

  field.className = "form-field";
  labelElement.htmlFor = id;
  labelElement.textContent = label;
  select.id = id;
  select.name = id;

  options.forEach(function (option) {
    const optionElement = document.createElement("option");
    optionElement.value = option.value;
    optionElement.textContent = option.label;

    if (option.value === selectedValue) {
      optionElement.selected = true;
    }

    select.appendChild(optionElement);
  });

  field.appendChild(labelElement);
  field.appendChild(select);
  return field;
}

// メモ入力用の textarea を作ります。
function createTextareaField(id, label, value) {
  const field = document.createElement("div");
  const labelElement = document.createElement("label");
  const textarea = document.createElement("textarea");

  field.className = "form-field";
  labelElement.htmlFor = id;
  labelElement.textContent = label;
  textarea.id = id;
  textarea.name = id;
  textarea.value = value || "";

  field.appendChild(labelElement);
  field.appendChild(textarea);
  return field;
}

// チェックボックス入力欄を作ります。
function createCheckboxField(id, label, checked) {
  const field = document.createElement("label");
  const input = document.createElement("input");
  const text = document.createElement("span");

  field.className = "checkbox-field";
  input.type = "checkbox";
  input.id = id;
  input.checked = Boolean(checked);
  text.textContent = label;

  field.appendChild(input);
  field.appendChild(text);
  return field;
}

// 家族追加・編集フォームを表示します。
function renderFamilyForm() {
  const formArea = getElement("family-form-area");

  if (!formArea || !lifePlanData) {
    return;
  }

  clearElement(formArea);

  const family = Array.isArray(lifePlanData.family) ? lifePlanData.family : [];
  const editingFamily = editingFamilyId
    ? family.find(function (member) {
        return member.id === editingFamilyId;
      })
    : null;
  const isEditing = Boolean(editingFamily);
  const form = document.createElement("form");
  const grid = document.createElement("div");
  const buttonRow = document.createElement("div");
  const submitButton = document.createElement("button");
  const cancelButton = document.createElement("button");
  const panel = createFormPanel(formArea, "familyForm");

  if (editingFamilyId && !editingFamily) {
    editingFamilyId = null;
  }

  form.id = "family-form";
  form.addEventListener("submit", handleFamilyFormSubmit);
  grid.className = "form-grid";

  form.appendChild(createTextElement("h3", "list-title", isEditing ? "家族編集" : "家族追加"));
  grid.appendChild(createTextField("family-name", "名前", true, isEditing ? editingFamily.name : ""));
  grid.appendChild(createDateField("family-birth-date", "生年月日", true, isEditing ? editingFamily.birthDate : ""));
  grid.appendChild(createTextField("family-relationship", "続柄", true, isEditing ? editingFamily.relationship : ""));
  grid.appendChild(createTextareaField("family-memo", "メモ", isEditing ? editingFamily.memo : ""));

  buttonRow.className = "button-row";
  submitButton.type = "submit";
  submitButton.className = "primary-button";
  submitButton.textContent = isEditing ? "家族情報を更新" : "家族を追加";
  buttonRow.appendChild(submitButton);

  if (isEditing) {
    cancelButton.type = "button";
    cancelButton.className = "secondary-button";
    cancelButton.textContent = "キャンセル";
    cancelButton.addEventListener("click", cancelEditFamily);
    buttonRow.appendChild(cancelButton);
  }

  form.appendChild(grid);
  form.appendChild(buttonRow);
  panel.appendChild(form);
  applyFormPanelState("familyForm");
}

// 家族フォームの内容を追加または更新します。
function handleFamilyFormSubmit(event) {
  event.preventDefault();

  const name = getInputValue("family-name");
  const birthDate = getInputValue("family-birth-date");
  const relationship = getInputValue("family-relationship");
  const memo = getInputValue("family-memo");

  if (!name) {
    showMessage("名前を入力してください", "error");
    return;
  }

  if (!birthDate) {
    showMessage("生年月日を入力してください", "error");
    return;
  }

  if (!relationship) {
    showMessage("続柄を入力してください", "error");
    return;
  }

  const message = editingFamilyId ? "家族情報を更新しました" : "家族を追加しました";
  saveChange("家族の変更前", message, data => {
    const fields = { name, birthDate, relationship, memo };
    if (editingFamilyId) {
      const person = data.family.find(member => member.id === editingFamilyId);
      requireValid(person, "更新する家族が見つかりません");
      Object.assign(person, fields);
    } else {
      data.family.push({ id: createId("family"), ...fields });
    }
  }, { formId: "family-form" });
}

// イベント追加フォームを表示します。
function renderEventForm() {
  const formArea = getElement("event-form-area");

  if (!formArea || !lifePlanData) {
    return;
  }

  clearElement(formArea);

  const form = document.createElement("form");
  const grid = document.createElement("div");
  const buttonRow = document.createElement("div");
  const submitButton = document.createElement("button");
  const cancelButton = document.createElement("button");
  const panel = createFormPanel(formArea, "eventForm");
  const categories = typeof EVENT_CATEGORIES === "undefined" ? ["その他"] : EVENT_CATEGORIES;
  const family = Array.isArray(lifePlanData.family) ? lifePlanData.family : [];
  const events = Array.isArray(lifePlanData.events) ? lifePlanData.events : [];
  const editingEvent = editingEventId
    ? events.find(function (event) {
        return event.id === editingEventId;
      })
    : null;
  const isEditing = Boolean(editingEvent);
  const selectedCategory = isEditing ? editingEvent.category || "その他" : "その他";
  const categoryValues = categories.includes(selectedCategory) ? categories : categories.concat(selectedCategory);
  const categoryOptions = categoryValues.map(function (category) {
    return {
      value: category,
      label: category
    };
  });
  const familyOptions = [
    {
      value: "",
      label: "家族全体"
    }
  ].concat(
    family.map(function (member) {
      return {
        value: member.id,
        label: member.name
      };
    })
  );
  grid.appendChild(createEventNumberField("event-month", "予定月（任意）", false, "1〜12", editingEvent?.scheduledMonth));
  grid.appendChild(createEventNumberField("event-day", "予定日（任意）", false, "基準日と同月なら日も指定", editingEvent?.scheduledDay));
  const paid = createCheckboxField("event-paid", "支払済み（年間計画には残す）", Boolean(editingEvent?.paid));
  const excluded = createCheckboxField("event-excluded", "調整用・計算対象外", Boolean(editingEvent?.excluded));
  // 対象外を解除した場合に、以前の支払状態を取り戻せるようにする。
  const syncStatus = () => { paid.querySelector("input").disabled = excluded.querySelector("input").checked; };
  excluded.addEventListener("change", syncStatus);
  syncStatus();
  grid.append(paid, excluded);

  form.id = "event-form";
  form.addEventListener("submit", handleEventFormSubmit);
  grid.className = "form-grid";

  if (editingEventId && !editingEvent) {
    editingEventId = null;
  }

  form.appendChild(createTextElement("h3", "list-title", isEditing ? "イベント編集" : "イベント追加"));
  grid.appendChild(createTextField("event-name", "イベント名", true, isEditing ? editingEvent.name : ""));
  grid.appendChild(createSelectField("event-category", "カテゴリ", categoryOptions, selectedCategory));
  grid.appendChild(createSelectField("event-target-family", "対象者", familyOptions, isEditing ? editingEvent.targetFamilyId || "" : ""));
  grid.appendChild(
    createEventNumberField("event-scheduled-year", "予定年", false, "2030", isEditing ? editingEvent.scheduledYear : null)
  );
  grid.appendChild(
    createEventNumberField("event-target-age", "対象者の年齢", false, "18", isEditing ? editingEvent.targetAge : null)
  );
  grid.appendChild(createEventNumberField("event-amount", "金額", true, "1000000", isEditing ? editingEvent.amount : null));
  grid.appendChild(createTextareaField("event-memo", "メモ", isEditing ? editingEvent.memo : ""));

  buttonRow.className = "button-row";
  submitButton.type = "submit";
  submitButton.className = "primary-button";
  submitButton.textContent = isEditing ? "イベントを更新" : "イベントを追加";

  buttonRow.appendChild(submitButton);

  if (isEditing) {
    cancelButton.type = "button";
    cancelButton.className = "secondary-button";
    cancelButton.textContent = "キャンセル";
    cancelButton.addEventListener("click", cancelEditEvent);
    buttonRow.appendChild(cancelButton);
  }

  form.appendChild(grid);
  form.appendChild(buttonRow);
  panel.appendChild(form);
  applyFormPanelState("eventForm");
}

// イベント追加フォームの送信内容をチェックして保存します。
function handleEventFormSubmit(event) {
  event.preventDefault();

  const name = getInputValue("event-name");
  const category = getInputValue("event-category") || "その他";
  const targetFamilyId = getInputValue("event-target-family") || null;
  const scheduledYearText = getInputValue("event-scheduled-year");
  const targetAgeText = getInputValue("event-target-age");
  const amount = getInputNumber("event-amount");
  const memo = getInputValue("event-memo");
  const hasScheduledYear = scheduledYearText !== "";
  const hasTargetAge = targetAgeText !== "";

  if (!name) {
    showMessage("イベント名を入力してください", "error");
    return;
  }

  if (amount <= 0) {
    showMessage("金額は1円以上で入力してください", "error");
    return;
  }

  if (!hasScheduledYear && !hasTargetAge) {
    showMessage("予定年または対象者の年齢を入力してください", "error");
    return;
  }

  if (!targetFamilyId && hasTargetAge && !hasScheduledYear) {
    showMessage("対象者の年齢で登録する場合は、対象者を選択してください", "error");
    return;
  }

  const eventValues = {
    id: editingEventId || createId("event"),
    name: name,
    targetFamilyId: targetFamilyId,
    scheduledYear: hasScheduledYear ? getInputNumber("event-scheduled-year") : null,
    targetAge: targetFamilyId && hasTargetAge ? getInputNumber("event-target-age") : null,
    scheduledMonth: optionalAmount("event-month"),
    scheduledDay: optionalAmount("event-day"),
    paid: getElement("event-paid").checked,
    excluded: getElement("event-excluded").checked,
    amount: amount,
    category: category,
    memo: memo
  };

  const message = editingEventId ? "イベントを更新しました" : "イベントを追加しました";
  saveChange("イベントの変更前", message, data => {
    if (editingEventId) {
      const item = data.events.find(entry => entry.id === editingEventId);
      requireValid(item, "更新するイベントが見つかりません");
      Object.assign(item, eventValues);
    } else {
      data.events.push(eventValues);
    }
  }, { formId: "event-form" });
}

// 資産・収入・支出の編集フォームを表示します。
function renderFinanceForm() {
  const formArea = getElement("finance-form-area");

  if (!formArea || !lifePlanData) {
    return;
  }

  clearElement(formArea);

  const assets = lifePlanData.assets || {};
  const income = lifePlanData.income || {};
  const expenses = lifePlanData.expenses || {};
  const mortgage = lifePlanData.mortgage || {};
  const form = document.createElement("form");
  const buttonRow = document.createElement("div");
  const submitButton = document.createElement("button");
  const panel = createFormPanel(formArea, "financeForm");

  form.id = "finance-form";
  form.addEventListener("submit", event => {
    handleFinanceFormSubmit(event);
    // 保存失敗時には未確定のフォームが残る。理由もそのフォームに残す。
    if (getElement("finance-form") === form) {
      getElement("finance-error").textContent = getElement("app-message").textContent;
    }
  });
  appendBaseDateEditor(form);

  appendFinanceItemEditorSection(form, {
    title: "現金預金",
    listId: "finance-cash-accounts-list",
    totalId: "finance-cash-accounts-total",
    itemPrefix: "cash",
    addButtonText: "口座を追加",
    items: assets.cashAccounts,
    note: "口座ごとの残高を入力します。合計を総資産に反映します。"
  });

  appendFinanceItemEditorSection(form, {
    title: "投資資産",
    listId: "finance-investment-items-list",
    totalId: "finance-investment-items-total",
    itemPrefix: "investment",
    addButtonText: "投資項目を追加",
    items: assets.investmentItems,
    note: "日本株式・米国株式・投資信託などを入力します。合計を総資産に反映します。"
  });

  appendFinanceFormGroup(
    form,
    "その他資産・負債",
    [
      {
        id: "finance-assets-insurance",
        label: "保険解約返戻金（参考・総資産外）",
        value: assets.insurance
      },
      { id: "finance-assets-other-assets", label: "その他資産", value: assets.otherAssets },
      { id: "finance-other-liabilities", label: "その他負債（住宅ローンを除く）", value: assets.otherLiabilities, min: "0" }
    ],
    "その他負債の残高は将来も固定です。保険解約返戻金は総資産に含めません。"
  );
  const debtCard = form.lastElementChild;
  const otherDebt = debtCard.querySelector("#finance-other-liabilities");
  if (!hasValue(assets.otherLiabilities)) {
    otherDebt.value = "";
    otherDebt.placeholder = "なしの場合は0";
    debtCard.appendChild(createTextElement("p", "debt-notice",
      "旧負債 " + formatYen(assets.liabilities) + " ／ 住宅ローン " + formatYen(mortgage.currentBalance) +
      "。内訳確定までは、現在は旧負債、将来は住宅ローンのみを控除します。住宅ローン残高も確認してください。"));
    debtCard.appendChild(createCheckboxField("confirm-debt-split", "住宅ローンとその他負債の内訳を確定する", false));
  } else {
    otherDebt.required = true;
  }

  appendFinanceFormGroup(form, "収入", [
    { id: "finance-income-salary", label: "手取り年収", value: income.salary },
    { id: "finance-income-bonus", label: "賞与", value: income.bonus },
    { id: "finance-income-allowance", label: "手当", value: income.allowance },
    { id: "finance-income-other-income", label: "その他収入", value: income.otherIncome }
  ]);
  const incomeCard = form.lastElementChild;
  for (const [key, label] of [["bonus", "賞与"], ["otherIncome", "その他収入"]]) {
    const input = incomeCard.querySelector(key === "bonus" ? "#finance-income-bonus" : "#finance-income-other-income");
    appendScheduleEditor(incomeCard, label + "受取", income[key + "Schedule"], input, key);
  }
  appendFinanceItemEditorSection(form, {
    title: "毎月支出",
    listId: "finance-monthly-items-list",
    totalId: "finance-monthly-items-total",
    annualizedId: "finance-monthly-items-annualized-total",
    itemPrefix: "monthly",
    addButtonText: "毎月支出を追加",
    items: expenses.monthlyItems,
    note: "自動連動では、下の住宅ローン設定で選んだ項目を返済予定額に置き換えます。入力額は保持します。"
  });

  appendFinanceItemEditorSection(form, {
    title: "毎年支出",
    listId: "finance-annual-items-list",
    totalId: "finance-annual-items-total",
    itemPrefix: "annual",
    addButtonText: "毎年支出を追加",
    items: expenses.annualItems,
    note: "固都税や自動車税など、年単位の支出を入力します。"
  });

  appendFinanceFormGroup(
    form,
    "住宅ローン設定",
    [
      { id: "mortgage-current-balance", label: "住宅ローン現在残高", value: mortgage.currentBalance },
      {
        id: "mortgage-annual-interest-rate",
        label: "住宅ローン金利",
        value: mortgage.annualInterestRate,
        step: "0.01",
        min: "0",
        inputMode: "decimal"
      },
      { id: "mortgage-monthly-payment", label: "毎月返済額", value: mortgage.monthlyPayment }
    ],
    "住宅ローン残高は金利・毎月返済額から概算計算しています。金融機関の返済予定表とは一致しない場合があります。"
  );
  appendLoanEditor(form, mortgage);

  buttonRow.className = "button-row";
  submitButton.type = "submit";
  submitButton.className = "primary-button";
  submitButton.textContent = "保存";
  buttonRow.appendChild(submitButton);
  groupFinanceInputs(form, buttonRow);
  form.appendChild(buttonRow);
  panel.appendChild(form);
  updateFinanceItemTotals();
  applyFormPanelState("financeForm");
}

// フォーム送信時に入力値をデータへ反映します。
function handleFinanceFormSubmit(event) {
  event.preventDefault();
  if (!getInputValue("mortgage-current-balance")) {
    showMessage("住宅ローン現在残高を入力してください。ない場合は0円です。", "error");
    return;
  }
  const otherDebtText = getInputValue("finance-other-liabilities");
  const confirmation = getElement("confirm-debt-split");
  const mortgageBalance = getInputNumber("mortgage-current-balance");
  if (confirmation && !confirmation.checked &&
      (otherDebtText || mortgageBalance !== lifePlanData.mortgage.currentBalance)) {
    showMessage("負債を変更するには、その他負債の金額を入力し、内訳の確定にチェックしてください。", "error");
    return;
  }
  if ((!confirmation || confirmation.checked) && !otherDebtText) {
    showMessage("その他負債を入力してください。ない場合は0円です。", "error");
    return;
  }
  saveChange("資産・収入・支出の変更前", "資産・収入・支出を更新しました", data => {
    if (!confirmation || confirmation.checked) data.assets.otherLiabilities = Number(otherDebtText);
    const cashAccounts = collectFinanceItems("finance-cash-accounts-list", "cash");
    const investmentItems = collectFinanceItems("finance-investment-items-list", "investment");
    const monthlyItems = collectFinanceItems("finance-monthly-items-list", "monthly");
    const annualItems = collectFinanceItems("finance-annual-items-list", "annual");

    data.assets = Object.assign({}, data.assets || {}, {
      cashAccounts: cashAccounts,
      investmentItems: investmentItems,
      insurance: getInputNumber("finance-assets-insurance"),
      otherAssets: getInputNumber("finance-assets-other-assets")
    });

    Object.assign(data.income, {
      salary: getInputNumber("finance-income-salary"),
      bonus: getInputNumber("finance-income-bonus"),
      allowance: getInputNumber("finance-income-allowance"),
      otherIncome: getInputNumber("finance-income-other-income")
    });

    data.expenses = Object.assign({}, data.expenses || {}, {
      monthlyItems: monthlyItems,
      annualItems: annualItems
    });

    Object.assign(data.mortgage, {
      currentBalance: mortgageBalance,
      annualInterestRate: getInputNumber("mortgage-annual-interest-rate"),
      monthlyPayment: getInputNumber("mortgage-monthly-payment")
    });
    if (hasValue(data.assets.otherLiabilities)) data.assets.liabilities = calculateLiabilities(data);
    saveProjectionInputs(data);
  }, { formId: "finance-form" });
}

// NISA枠管理セクションを資産設定とドル建終身保険の間に用意します。
function ensureNisaSection() {
  let section = getElement("nisa-section");

  if (section) {
    return section;
  }

  section = document.createElement("section");
  section.id = "nisa-section";
  section.className = "priority-section priority-nisa";
  section.setAttribute("aria-labelledby", "nisa-heading");

  const heading = createTextElement("h2", "", "NISA枠管理");
  const contentArea = document.createElement("div");

  heading.id = "nisa-heading";
  contentArea.id = "nisa-content-area";
  section.appendChild(heading);
  section.appendChild(contentArea);

  const dollarInsuranceSection = getElement("dollar-insurance-section");
  const chartSection = getElement("asset-chart-section");
  const historySection = getElement("history-section");
  const main = document.querySelector ? document.querySelector("main") : document.body;

  if (historySection && historySection.parentNode) {
    historySection.parentNode.insertBefore(section, historySection.nextSibling);
  } else if (dollarInsuranceSection && dollarInsuranceSection.parentNode) {
    dollarInsuranceSection.parentNode.insertBefore(section, dollarInsuranceSection);
  } else if (chartSection && chartSection.parentNode) {
    chartSection.parentNode.insertBefore(section, chartSection);
  } else if (main) {
    main.appendChild(section);
  }

  return section;
}

// NISA管理枠に紐づく家族名を返します。
function getNisaMemberDisplayName(member) {
  const family = Array.isArray(lifePlanData && lifePlanData.family)
    ? lifePlanData.family
    : [];
  const familyMember = family.find(function (candidate) {
    return candidate.id === member.familyMemberId;
  });

  return familyMember ? familyMember.name : member.fallbackName || "未選択";
}

// NISA管理枠IDから対象データを取得します。
function getNisaMemberById(memberId) {
  const members =
    lifePlanData &&
    lifePlanData.nisaManagement &&
    Array.isArray(lifePlanData.nisaManagement.members)
      ? lifePlanData.nisaManagement.members
      : [];

  return members.find(function (member) {
    return member.id === memberId;
  }) || null;
}

// NISAサマリー用に現在年または最新年の計算結果を選びます。
function getNisaSummaryRow(member) {
  const schedule = calculateNisaMemberSchedule(member.records, NISA_RULES);
  const currentYear = Math.max(NISA_RULES.startYear, new Date().getFullYear());
  const currentYearRow = schedule.find(function (row) {
    return row.year === currentYear;
  });

  if (currentYearRow) {
    return currentYearRow;
  }

  if (schedule.length > 0) {
    return schedule[schedule.length - 1];
  }

  return calculateNisaMemberSchedule([
    {
      id: "nisa-summary-empty",
      year: currentYear,
      tsumitatePurchaseAmount: 0,
      growthPurchaseAmount: 0,
      tsumitateSoldBookValue: 0,
      growthSoldBookValue: 0,
      memo: ""
    }
  ], NISA_RULES)[0];
}

// NISA制度の固定値と注意点を表示します。
function renderNisaRulesNotice(container) {
  const notice = document.createElement("details");
  const summary = document.createElement("summary");
  const list = document.createElement("ul");
  const notes = [
    "2024年以降が対象です。年間枠はつみたて120万円・成長240万円、生涯枠は合計1,800万円（成長1,200万円）です。",
    "売却した取得簿価分は翌年以降に再利用できますが、売却した年の年間投資枠は戻りません。",
    "売却簿価は売却金額ではなく、NISAでの取得時金額です。",
    "本機能は総資産に反映しない参考機能です。証券会社の表示を優先してください。"
  ];

  notice.className = "nisa-rules-note nisa-rules-disclosure";
  notice.open = false;
  summary.textContent = "制度と入力の注意";
  notice.appendChild(summary);
  notes.forEach(function (note) {
    const item = document.createElement("li");
    item.textContent = note;
    list.appendChild(item);
  });
  notice.appendChild(list);
  container.appendChild(notice);
}

// 人物別NISAサマリーの1項目を追加します。
function appendNisaSummaryItem(container, label, value, note, groupClass) {
  const item = document.createElement("div");
  const labelElement = createTextElement("span", "nisa-summary-label", label);
  const valueElement = createTextElement("strong", "nisa-summary-value", value);
  const noteElement = note ? createTextElement("span", "nisa-summary-note", note) : null;

  item.className = `nisa-summary-item ${groupClass || ""}`.trim();
  item.appendChild(labelElement);
  item.appendChild(valueElement);
  if (noteElement) {
    item.appendChild(noteElement);
  }
  container.appendChild(item);
}

// 1人分のNISA対象者選択欄を表示します。
function renderNisaMemberSelector(container, member, memberIndex) {
  const family = Array.isArray(lifePlanData.family) ? lifePlanData.family : [];
  const options = [{ value: "", label: "未選択" }].concat(
    family.map(function (familyMember) {
      return {
        value: familyMember.id,
        label: `${familyMember.name}（${familyMember.relationship || "続柄未設定"}）`
      };
    })
  );
  const row = document.createElement("div");
  const selectField = createSelectField(
    `nisa-target-${member.id}`,
    "管理する家族",
    options,
    member.familyMemberId
  );
  const saveButton = document.createElement("button");

  row.id = "nisa-selector-" + member.id;
  row.className = "nisa-member-selector";
  saveButton.type = "button";
  saveButton.className = "secondary-button small-button";
  saveButton.textContent = "更新";
  saveButton.setAttribute("aria-label", `NISA ${memberIndex + 1}人目の対象者を更新`);
  saveButton.title = "対象者を更新";
  saveButton.addEventListener("click", function () {
    handleNisaMemberSelection(member.id);
  });

  row.appendChild(selectField);
  row.appendChild(saveButton);
  container.appendChild(row);
}

// NISA対象者を保存し、2枠への同一家族登録を防ぎます。
function handleNisaMemberSelection(memberId) {
  const member = getNisaMemberById(memberId);
  const selectedFamilyMemberId = getInputValue(`nisa-target-${memberId}`);

  if (!member) {
    showMessage("NISA管理対象者が見つかりません", "error");
    return;
  }

  const duplicateMember = lifePlanData.nisaManagement.members.find(function (candidate) {
    return (
      candidate.id !== memberId &&
      selectedFamilyMemberId &&
      candidate.familyMemberId === selectedFamilyMemberId
    );
  });

  if (duplicateMember) {
    showMessage("同じ家族を2つのNISA管理枠に設定することはできません", "error");
    return;
  }

  saveChange("NISA対象者の変更前", "NISA管理対象者を更新しました", data => {
    data.nisaManagement.members.find(item => item.id === memberId).familyMemberId = selectedFamilyMemberId;
  }, { formId: "nisa-selector-" + memberId });
}

// 1人分の最新NISAサマリーを表示します。
function renderNisaMemberSummary(container, member) {
  const summaryRow = getNisaSummaryRow(member);
  const summary = document.createElement("div");
  const heading = createTextElement(
    "h4",
    "nisa-summary-heading",
    `${summaryRow.year}年の年間残り枠`
  );

  summary.className = "nisa-summary";
  summary.append(heading, createTextElement("strong", "nisa-remaining", formatYen(summaryRow.annualTotalRemaining)),
    createTextElement("span", "list-meta", "買付合計 " + formatYen(summaryRow.purchaseTotal)),
    nisaProgress("つみたて", summaryRow.tsumitatePurchaseAmount, summaryRow.annualTsumitateRemaining, NISA_RULES.annualTsumitateLimit),
    nisaProgress("成長投資", summaryRow.growthPurchaseAmount, summaryRow.annualGrowthRemaining, NISA_RULES.annualGrowthLimit));
  const summaryGrid = document.createElement("div");
  summaryGrid.className = "nisa-summary-grid";
  appendNisaSummaryItem(summaryGrid, "年初の生涯枠残り", formatYen(summaryRow.lifetimeTotalRemainingAtStart),
    "うち成長 " + formatYen(summaryRow.lifetimeGrowthRemainingAtStart), "nisa-summary-start");
  appendNisaSummaryItem(
    summaryGrid,
    "年末の保有簿価",
    formatYen(summaryRow.endTotalBookValue),
    `つみたて ${formatYen(summaryRow.endTsumitateBookValue)}・成長 ${formatYen(summaryRow.endGrowthBookValue)}`,
    "nisa-summary-book"
  );
  appendNisaSummaryItem(
    summaryGrid,
    "翌年復活予定額",
    formatYen(summaryRow.nextYearRestorationAmount),
    "当年売却簿価（年間枠は戻りません）",
    "nisa-summary-restoration"
  );
  appendNisaSummaryItem(
    summaryGrid,
    "翌年初の生涯枠残り",
    formatYen(summaryRow.nextYearLifetimeTotalRemaining),
    `うち成長投資枠 ${formatYen(summaryRow.nextYearLifetimeGrowthRemaining)}`,
    "nisa-summary-lifetime"
  );

  renderNisaRecordForm(summary, member);
  summary.appendChild(summaryGrid);
  container.appendChild(summary);
}

// NISA年次記録の新規入力で使う初期年を返します。
function getDefaultNisaRecordYear(member) {
  const usedYears = new Set(
    (Array.isArray(member.records) ? member.records : []).map(function (record) {
      return toNumber(record.year);
    })
  );
  let year = Math.max(NISA_RULES.startYear, new Date().getFullYear());

  while (usedYears.has(year)) {
    year += 1;
  }

  return year;
}

// 1人分のNISA年次記録フォームを表示します。
function renderNisaRecordForm(container, member) {
  const editingRecordId = editingNisaRecordIds[member.id] || null;
  const editingRecord = editingRecordId
    ? member.records.find(function (record) {
        return record.id === editingRecordId;
      })
    : null;
  const record = editingRecord || {
    year: getDefaultNisaRecordYear(member),
    tsumitatePurchaseAmount: 0,
    growthPurchaseAmount: 0,
    tsumitateSoldBookValue: 0,
    growthSoldBookValue: 0,
    memo: ""
  };
  const form = document.createElement("form");
  const grid = document.createElement("div");
  const buttonRow = document.createElement("div");
  const submitButton = document.createElement("button");
  const cancelButton = document.createElement("button");
  const disclosure = document.createElement("details");
  const disclosureSummary = document.createElement("summary");
  const fieldPrefix = `nisa-${member.id}`;

  disclosure.className = "nisa-record-form-disclosure";
  disclosure.open = Boolean(editingRecord);
  disclosureSummary.textContent = editingRecord ? "年次記録を編集中" : "年次記録を追加";
  form.id = "nisa-form-" + member.id;
  form.className = "nisa-record-form";
  form.dataset.memberId = member.id;
  form.addEventListener("submit", function (event) {
    handleNisaRecordSubmit(event, member.id);
  });

  grid.className = "form-grid nisa-record-form-grid";
  [
    createNumberField(`${fieldPrefix}-year`, "年", record.year, "1", NISA_RULES.startYear, "numeric"),
    createNumberField(`${fieldPrefix}-tsumitate-purchase`, "つみたて買付額", record.tsumitatePurchaseAmount, "1", "0", "numeric"),
    createNumberField(`${fieldPrefix}-growth-purchase`, "成長買付額", record.growthPurchaseAmount, "1", "0", "numeric"),
    createNumberField(`${fieldPrefix}-tsumitate-sold`, "つみたて売却簿価", record.tsumitateSoldBookValue, "1", "0", "numeric"),
    createNumberField(`${fieldPrefix}-growth-sold`, "成長売却簿価", record.growthSoldBookValue, "1", "0", "numeric"),
    createTextareaField(`${fieldPrefix}-memo`, "メモ", record.memo)
  ].forEach(function (field) {
    grid.appendChild(field);
  });

  const yearInput = grid.querySelector("input");
  yearInput.required = true;
  form.append(createTextElement("strong", "nisa-editor-name", ""), grid);
  yearInput.addEventListener("input", () => updateNisaEditorTitle(form));
  updateNisaEditorTitle(form);
  form.appendChild(createTextElement(
    "p",
    "list-memo nisa-sold-note",
    "売却簿価は売却金額ではなく、NISAでの取得時金額です。"
  ));

  buttonRow.className = "button-row";
  submitButton.type = "submit";
  submitButton.className = "primary-button small-button";
  submitButton.textContent = editingRecord ? "年次記録を更新" : "年次記録を追加";
  buttonRow.appendChild(submitButton);

  if (editingRecord) {
    cancelButton.type = "button";
    cancelButton.className = "secondary-button small-button";
    cancelButton.textContent = "編集をキャンセル";
    cancelButton.addEventListener("click", function () {
      cancelEditNisaRecord(member.id);
    });
    buttonRow.appendChild(cancelButton);
  }

  form.appendChild(buttonRow);
  disclosure.appendChild(disclosureSummary);
  disclosure.appendChild(form);
  container.appendChild(disclosure);
}

// NISA年次記録の入力値を取得します。
function getNisaRecordInput(memberId, recordId) {
  const fieldPrefix = `nisa-${memberId}`;

  return {
    id: recordId || createId("nisa-record"),
    year: getInputNumber(`${fieldPrefix}-year`),
    tsumitatePurchaseAmount: getInputNumber(`${fieldPrefix}-tsumitate-purchase`),
    growthPurchaseAmount: getInputNumber(`${fieldPrefix}-growth-purchase`),
    tsumitateSoldBookValue: getInputNumber(`${fieldPrefix}-tsumitate-sold`),
    growthSoldBookValue: getInputNumber(`${fieldPrefix}-growth-sold`),
    memo: getInputValue(`${fieldPrefix}-memo`)
  };
}

// NISA年次記録を追加または更新します。
function handleNisaRecordSubmit(event, memberId) {
  event.preventDefault();

  const member = getNisaMemberById(memberId);
  const editingRecordId = editingNisaRecordIds[memberId] || null;

  if (!member) {
    showMessage("NISA管理対象者が見つかりません", "error");
    return;
  }

  const recordValues = getNisaRecordInput(memberId, editingRecordId);
  saveNisaRecords(memberId, member.records.filter(item => item.id !== editingRecordId).concat(recordValues),
    editingRecordId ? "NISA年次記録を更新しました" : "NISA年次記録を追加しました", true);
}

// 削除でも後続年を含めて再検証し、売却超過や負の残高を保存しません。
function saveNisaRecords(memberId, records, message, closeForm) {
  const validation = validateNisaMemberRecords(records);
  if (!validation.isValid) {
    showMessage(validation.message, "error");
    return;
  }
  saveChange("NISA年次記録の変更前", message, data => {
    data.nisaManagement.members.find(item => item.id === memberId).records = records;
  }, closeForm ? { nisaMemberId: memberId, formId: "nisa-form-" + memberId } : {});
}

// NISA年次記録の編集を開始します。
function startEditNisaRecord(memberId, recordId) {
  const member = getNisaMemberById(memberId);
  const record = member && member.records.find(function (candidate) {
    return candidate.id === recordId;
  });

  if (!record) {
    showMessage("編集するNISA年次記録が見つかりません", "error");
    return;
  }

  if (!confirmEditSwitch("nisa-form-" + memberId)) return;
  editingNisaRecordIds[memberId] = recordId;
  refreshNisaForms("nisa-form-" + memberId);

  const form = getElement(`nisa-form-${memberId}`);
  if (form && typeof form.scrollIntoView === "function") {
    form.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  showMessage(`${record.year}年のNISA記録を編集できます`, "success");
}

// NISA年次記録の編集をキャンセルします。
function cancelEditNisaRecord(memberId) {
  delete editingNisaRecordIds[memberId];
  refreshNisaForms("nisa-form-" + memberId);
  showMessage("NISA年次記録の編集をキャンセルしました", "success");
}

// NISA年次記録を削除し、以後の枠を再計算します。
function handleDeleteNisaRecord(memberId, recordId) {
  const member = getNisaMemberById(memberId);
  const record = member && member.records.find(function (candidate) {
    return candidate.id === recordId;
  });

  if (!record) {
    showMessage("削除するNISA年次記録が見つかりません", "error");
    return;
  }

  const shouldDelete = confirm(
    `${record.year}年のNISA記録を削除しますか？この年以降の残り枠計算が変わります。`
  );

  if (!shouldDelete) {
    return;
  }

  saveNisaRecords(memberId, member.records.filter(item => item.id !== recordId),
    "NISA年次記録を削除しました", editingNisaRecordIds[memberId] === recordId);
}

// 1人分のNISA年次一覧を表示します。
function renderNisaRecords(container, member) {
  const schedule = calculateNisaMemberSchedule(member.records, NISA_RULES);
  const heading = createTextElement("h4", "list-title", "年次記録");
  const scroll = document.createElement("div");
  const table = document.createElement("table");
  const head = document.createElement("thead");
  const headRow = document.createElement("tr");
  const body = document.createElement("tbody");
  const headers = [
    "年",
    "つみたて買付",
    "成長買付",
    "買付合計",
    "つみたて売却簿価",
    "成長売却簿価",
    "年末総簿価",
    "当年年間残り",
    "翌年総枠残り",
    "翌年成長枠残り",
    "メモ",
    "操作"
  ];

  container.appendChild(heading);

  if (schedule.length === 0) {
    container.appendChild(createTextElement(
      "p",
      "list-meta",
      "年次記録はまだありません。2024年以降の記録を追加してください。"
    ));
    return;
  }

  const years = createTextElement("div", "nisa-years", "");
  const detail = planDetails("年次記録の詳細表");
  detail.open = window.matchMedia("(min-width: 1000px)").matches;
  scroll.className = "table-scroll nisa-table-scroll";
  table.className = "nisa-record-table";

  headers.forEach(function (header) {
    appendTableHeaderCell(headRow, header);
  });
  head.appendChild(headRow);

  schedule.forEach(function (row) {
    addNisaRecordDetail(years, member, row);
    const tableRow = document.createElement("tr");
    const actionCell = document.createElement("td");
    const actionRow = document.createElement("div");
    const editButton = document.createElement("button");
    const deleteButton = document.createElement("button");

    appendTableCell(tableRow, String(row.year));
    appendTableCell(tableRow, formatYen(row.tsumitatePurchaseAmount), "number-cell");
    appendTableCell(tableRow, formatYen(row.growthPurchaseAmount), "number-cell");
    appendTableCell(tableRow, formatYen(row.purchaseTotal), "number-cell");
    appendTableCell(tableRow, formatYen(row.tsumitateSoldBookValue), "number-cell");
    appendTableCell(tableRow, formatYen(row.growthSoldBookValue), "number-cell");
    appendTableCell(tableRow, formatYen(row.endTotalBookValue), "number-cell");
    appendTableCell(tableRow, formatYen(row.annualTotalRemaining), "number-cell");
    appendTableCell(tableRow, formatYen(row.nextYearLifetimeTotalRemaining), "number-cell");
    appendTableCell(tableRow, formatYen(row.nextYearLifetimeGrowthRemaining), "number-cell");
    appendTableCell(tableRow, row.memo || "-");

    actionRow.className = "nisa-record-actions";
    editButton.type = "button";
    editButton.className = "secondary-button nisa-action-button";
    editButton.textContent = "編集";
    editButton.addEventListener("click", function () {
      startEditNisaRecord(member.id, row.id);
    });

    deleteButton.type = "button";
    deleteButton.className = "danger-button nisa-action-button";
    deleteButton.textContent = "削除";
    deleteButton.addEventListener("click", function () {
      handleDeleteNisaRecord(member.id, row.id);
    });

    actionRow.appendChild(editButton);
    actionRow.appendChild(deleteButton);
    actionCell.appendChild(actionRow);
    tableRow.appendChild(actionCell);
    body.appendChild(tableRow);
  });

  table.appendChild(head);
  table.appendChild(body);
  scroll.appendChild(table);
  detail.append(scroll);
  container.append(years, detail);
}

// 本人・配偶者の2人分を分けてNISA枠管理画面へ表示します。
function renderNisaSection() {
  const section = ensureNisaSection();
  const contentArea = getElement("nisa-content-area");

  if (!section || !contentArea || !lifePlanData) {
    return;
  }

  clearElement(contentArea);

  const members = lifePlanData.nisaManagement.members;
  members.forEach(function (member, memberIndex) {
    const card = document.createElement("article");
    const title = createTextElement(
      "h3",
      "nisa-member-title",
      getNisaMemberDisplayName(member)
    );

    card.id = `nisa-member-card-${member.id}`;
    card.className = "nisa-member-card";
    card.appendChild(title);
    renderNisaMemberSummary(card, member);
    renderNisaRecords(card, member);
    const target = planDetails("対象者の設定");
    renderNisaMemberSelector(target, member, memberIndex);
    card.append(target);
    contentArea.appendChild(card);
  });
  setupNisaSwitch(contentArea, members);
  renderNisaRulesNotice(contentArea);
}

// 既存の住宅ローン計算結果を、独立した推移ビューとして表示します。
function renderMortgageScheduleSection() {
  const container = getElement("mortgage-schedule-view");

  if (!container) {
    return;
  }

  clearElement(container);

  if (!Array.isArray(lifePlanResults) || lifePlanResults.length === 0) {
    container.appendChild(createTextElement("p", "list-meta", "表示できる住宅ローン計算結果がありません。"));
    return;
  }

  const firstResult = lifePlanResults[0];
  const finalResult = lifePlanResults[lifePlanResults.length - 1];
  const projection = projectMortgage(lifePlanData, { extend: true });
  const summary = document.createElement("div");
  const summaryItems = [
    { label: "表示開始年の残高", value: formatYen(firstResult.mortgageStartBalance) },
    { label: "最終年の残高", value: formatYen(finalResult.mortgageEndBalance) },
    {
      label: "完済予定",
      value: payoffLabel(projection)
    }
  ];

  summary.className = "mortgage-summary-grid";
  summaryItems.forEach(function (item) {
    const summaryItem = document.createElement("div");
    summaryItem.className = "mortgage-summary-item";
    summaryItem.appendChild(createTextElement("span", "mortgage-summary-label", item.label));
    summaryItem.appendChild(createTextElement("strong", "mortgage-summary-value", item.value));
    summary.appendChild(summaryItem);
  });
  container.appendChild(summary);
  appendLoanComparison(container, projection);

  const maximumBalance = Math.max.apply(
    null,
    lifePlanResults.map(function (result) {
      return Math.max(result.mortgageStartBalance, result.mortgageEndBalance, 0);
    }).concat([1])
  );
  const chartList = document.createElement("div");
  chartList.className = "mortgage-chart-list";

  lifePlanResults.forEach(function (result) {
    const row = document.createElement("div");
    const year = createTextElement("span", "mortgage-chart-year", `${result.year}年`);
    const barWrap = document.createElement("div");
    const bar = document.createElement("div");
    const values = document.createElement("div");
    const balance = createTextElement("strong", "mortgage-chart-balance", formatYen(result.mortgageEndBalance));
    const interest = createTextElement("span", "mortgage-chart-interest", `年間利息 ${formatYen(result.mortgageAnnualInterest)}`);

    row.className = "mortgage-chart-row";
    barWrap.className = "mortgage-chart-bar-wrap";
    bar.className = "mortgage-chart-bar";
    bar.style.width = `${Math.max((result.mortgageEndBalance / maximumBalance) * 100, 0)}%`;
    values.className = "mortgage-chart-values";

    barWrap.appendChild(bar);
    values.appendChild(balance);
    values.appendChild(interest);
    row.appendChild(year);
    row.appendChild(barWrap);
    row.appendChild(values);
    chartList.appendChild(row);
  });

  container.appendChild(chartList);
  container.appendChild(createTextElement(
    "p",
    "list-memo",
    "残高は既存の金利・毎月返済額による概算結果です。"
  ));
}

// ドル建終身保険セクションを画面に用意します。
function ensureDollarInsuranceSection() {
  let section = getElement("dollar-insurance-section");

  if (section) {
    return section;
  }

  section = document.createElement("section");
  section.id = "dollar-insurance-section";
  section.setAttribute("aria-labelledby", "dollar-insurance-heading");
  section.appendChild(createTextElement("h2", "", "ドル建終身保険"));

  const heading = section.querySelector ? section.querySelector("h2") : null;
  if (heading) {
    heading.id = "dollar-insurance-heading";
  }

  const summary = document.createElement("div");
  const formArea = document.createElement("div");
  const chart = document.createElement("div");

  summary.id = "dollar-insurance-summary";
  formArea.id = "dollar-insurance-form-area";
  chart.id = "dollar-insurance-chart";

  section.appendChild(summary);
  section.appendChild(formArea);
  section.appendChild(chart);

  const chartSection = getElement("asset-chart-section");
  const main = document.querySelector ? document.querySelector("main") : document.body;

  if (chartSection && chartSection.parentNode) {
    chartSection.parentNode.insertBefore(section, chartSection);
  } else if (main) {
    main.appendChild(section);
  }

  return section;
}

// ドル建終身保険の現在・最終サマリーを作ります。
function getDollarInsuranceSummary(data) {
  const insurance = data && data.dollarInsurance ? data.dollarInsurance : {};
  const family = Array.isArray(data && data.family) ? data.family : [];
  const schedule = Array.isArray(insurance.schedule) ? insurance.schedule : [];
  const targetFamily = family.find(function (member) {
    return member.id === insurance.targetFamilyMemberId;
  });
  const startYear = toNumber(data && data.settings && data.settings.startYear);
  const currentAge = targetFamily ? calculateAgeInYear(targetFamily.birthDate, startYear) : null;
  const currentRow = currentAge === null ? null : findDollarInsuranceRowByAge(data, currentAge);
  const finalRow = schedule.length > 0 ? schedule[schedule.length - 1] : null;
  const exchangeRate = toNumber(insurance.exchangeRate);

  return {
    exchangeRate: exchangeRate,
    targetName: targetFamily ? targetFamily.name : "未選択",
    currentAge: currentAge,
    currentRow: currentRow,
    currentCumulativePremiumUsd: currentRow ? toNumber(currentRow.cumulativePremiumUsd) : 0,
    currentCumulativePremiumJpy: currentRow ? toNumber(currentRow.cumulativePremiumUsd) * exchangeRate : 0,
    currentCashValueUsd: currentRow ? toNumber(currentRow.cashValueUsd) : 0,
    currentCashValueJpy: currentRow ? toNumber(currentRow.cashValueUsd) * exchangeRate : 0,
    finalAge: finalRow ? toNumber(finalRow.age) : null,
    finalCumulativePremiumUsd: finalRow ? toNumber(finalRow.cumulativePremiumUsd) : 0,
    finalCumulativePremiumJpy: finalRow ? toNumber(finalRow.cumulativePremiumUsd) * exchangeRate : 0,
    finalCashValueUsd: finalRow ? toNumber(finalRow.cashValueUsd) : 0,
    finalCashValueJpy: finalRow ? toNumber(finalRow.cashValueUsd) * exchangeRate : 0,
    returnRate: currentRow ? getDollarInsuranceDisplayReturnRate(currentRow) : null
  };
}

// ドル建終身保険のサマリーを表示します。
function renderDollarInsuranceSummary() {
  const summaryArea = getElement("dollar-insurance-summary");

  if (!summaryArea || !lifePlanData) {
    return;
  }

  clearElement(summaryArea);

  const insurance = lifePlanData.dollarInsurance || {};
  const summary = getDollarInsuranceSummary(lifePlanData);
  const currentPremiumUsdText = summary.currentRow ? formatUsd(summary.currentCumulativePremiumUsd) : "該当なし";
  const currentPremiumJpyText = summary.currentRow ? formatYen(summary.currentCumulativePremiumJpy) : "該当なし";
  const currentUsdText = summary.currentRow ? formatUsd(summary.currentCashValueUsd) : "該当なし";
  const currentJpyText = summary.currentRow ? formatYen(summary.currentCashValueJpy) : "該当なし";
  const finalPremiumUsdText = summary.finalAge === null ? "該当なし" : formatUsd(summary.finalCumulativePremiumUsd);
  const finalPremiumJpyText = summary.finalAge === null ? "該当なし" : formatYen(summary.finalCumulativePremiumJpy);
  const finalUsdText = summary.finalAge === null ? "該当なし" : formatUsd(summary.finalCashValueUsd);
  const finalJpyText = summary.finalAge === null ? "該当なし" : formatYen(summary.finalCashValueJpy);
  const card = document.createElement("article");

  card.className = "list-card";
  card.appendChild(createTextElement("h3", "list-title", insurance.policyName || "米国ドル建終身保険"));
  [
    `対象者: ${summary.targetName}`,
    `想定為替レート: 1 USD = ${summary.exchangeRate.toLocaleString("ja-JP", { maximumFractionDigits: 2 })}円`,
    `現在年齢: ${summary.currentAge === null ? "未設定" : `${summary.currentAge}歳`}`,
    `現在年齢に対応する払込累計額USD（参考）: ${currentPremiumUsdText}`,
    `現在年齢に対応する払込累計額円換算（総資産外）: ${currentPremiumJpyText}`,
    `現在年齢に対応する解約返戻金USD（参考）: ${currentUsdText}`,
    `現在年齢に対応する解約返戻金円換算（総資産外）: ${currentJpyText}`,
    `最終年齢の払込累計額USD（参考）: ${summary.finalAge === null ? "該当なし" : `${summary.finalAge}歳 / ${finalPremiumUsdText}`}`,
    `最終年齢の払込累計額円換算（総資産外）: ${finalPremiumJpyText}`,
    `最終年齢の解約返戻金USD（参考）: ${summary.finalAge === null ? "該当なし" : `${summary.finalAge}歳 / ${finalUsdText}`}`,
    `最終年齢の解約返戻金円換算（総資産外）: ${finalJpyText}`,
    `返戻率: ${summary.currentRow ? formatDollarInsuranceReturnRate(summary.currentRow) : "該当なし"}`
  ].forEach(function (text) {
    card.appendChild(createTextElement("p", "list-meta", text));
  });
  card.appendChild(
    createTextElement(
      "p",
      "list-memo",
      "このドル建終身保険の払込累計額・解約返戻金は、総資産・純資産・年末資産見込みには含めていません。総資産外の参考情報として表示しています。"
    )
  );

  if (insurance.memo) {
    card.appendChild(createTextElement("p", "list-memo", `メモ: ${insurance.memo}`));
  }

  summaryArea.appendChild(card);
}

// ドル建終身保険フォームを表示します。
function renderDollarInsuranceForm() {
  const formArea = getElement("dollar-insurance-form-area");

  if (!formArea || !lifePlanData) {
    return;
  }

  clearElement(formArea);

  const insurance = lifePlanData.dollarInsurance || {};
  const family = Array.isArray(lifePlanData.family) ? lifePlanData.family : [];
  const form = document.createElement("form");
  const grid = document.createElement("div");
  const buttonRow = document.createElement("div");
  const submitButton = document.createElement("button");
  const scheduleField = document.createElement("div");
  const scheduleLabel = document.createElement("label");
  const scheduleTextarea = document.createElement("textarea");
  const panel = createFormPanel(formArea, "dollarInsuranceForm");
  const familyOptions = [
    {
      value: "",
      label: "対象者を選択"
    }
  ].concat(
    family.map(function (member) {
      return {
        value: member.id,
        label: member.name || "名前未設定"
      };
    })
  );

  form.id = "dollar-insurance-form";
  form.addEventListener("submit", handleDollarInsuranceFormSubmit);
  grid.className = "form-grid";

  grid.appendChild(createTextField("dollar-insurance-policy-name", "保険名", true, insurance.policyName || ""));
  grid.appendChild(createSelectField("dollar-insurance-target-family", "対象者", familyOptions, insurance.targetFamilyMemberId || ""));
  grid.appendChild(
    createNumberField("dollar-insurance-exchange-rate", "想定為替レート", insurance.exchangeRate, "0.01", "0", "decimal")
  );
  grid.appendChild(createTextareaField("dollar-insurance-memo", "メモ", insurance.memo || ""));

  scheduleField.className = "form-field full-width-field";
  scheduleLabel.htmlFor = "dollar-insurance-schedule-text";
  scheduleLabel.textContent = "解約返戻金推移データ";
  scheduleTextarea.id = "dollar-insurance-schedule-text";
  scheduleTextarea.name = "dollar-insurance-schedule-text";
  scheduleTextarea.rows = 12;
  scheduleTextarea.placeholder =
    "保険年度,年齢,払込保険料累計USD,死亡保険金USD,解約返戻金USD,返戻率%,払済保険金USD,経過保険期間\n1,27,2393.16,180000,0,0,0,\n2,28,4786.32,180000,0,0,0,";
  scheduleTextarea.value = insurance.scheduleText || "";
  scheduleField.appendChild(scheduleLabel);
  scheduleField.appendChild(scheduleTextarea);
  const preview = createTextElement("div", "insurance-preview", "");
  preview.id = "insurance-preview";
  preview.hidden = true;
  scheduleTextarea.addEventListener("input", () => {
    preview.hidden = true;
    delete preview.dataset.reviewed;
  });
  scheduleField.appendChild(preview);

  buttonRow.className = "button-row";
  submitButton.type = "submit";
  submitButton.className = "primary-button";
  submitButton.textContent = "ドル建終身保険を保存";
  buttonRow.appendChild(submitButton);

  form.appendChild(createTextElement("h3", "list-title", "ドル建終身保険を編集"));
  form.appendChild(grid);
  form.appendChild(scheduleField);
  form.appendChild(
    createTextElement(
      "p",
      "list-memo",
      "8列のCSVまたはタブ区切りで入力してください。例：\"12,000\"。原文の変更時は保存前に解析結果を表示します。"
    )
  );
  form.appendChild(buttonRow);
  panel.appendChild(form);
  applyFormPanelState("dollarInsuranceForm");
}

// ドル建終身保険フォームの内容を保存します。
function handleDollarInsuranceFormSubmit(event) {
  event.preventDefault();

  const policy = lifePlanData.dollarInsurance;
  const scheduleText = getElement("dollar-insurance-schedule-text").value;
  const changed = scheduleText !== policy.scheduleText.replace(/\r\n?/g, "\n");
  let schedule = policy.schedule;
  if (changed) {
    try {
      schedule = parseDollarInsuranceScheduleText(scheduleText);
    } catch (error) {
      showMessage(error.message, "error");
      return;
    }
    const preview = getElement("insurance-preview");
    if (preview.dataset.reviewed !== scheduleText) {
      preview.replaceChildren();
      preview.hidden = false;
      preview.dataset.reviewed = scheduleText;
      preview.appendChild(createTextElement("strong", "", schedule.length
        ? "解析結果 " + schedule.length + "行（USD）。確認後、もう一度保存してください。"
        : "推移データを全件削除します。削除する場合だけもう一度保存してください。"));
      for (const row of schedule) {
        preview.appendChild(createTextElement("p", "list-meta",
          row.policyYear + "年度・" + row.age + "歳　払込 " + row.cumulativePremiumUsd +
          " ／ 死亡 " + row.deathBenefitUsd + " ／ 返戻 " + row.cashValueUsd + " ／ " +
          formatDollarInsuranceReturnRate(row) + (row.returnRate === null ? "（計算）" : "") +
          " ／ 払済 " + row.reducedPaidUpInsuranceUsd + " ／ " + row.elapsedPeriod));
      }
      preview.scrollIntoView({ block: "nearest" });
      showMessage("解析結果を確認してください。まだ保存されていません。", "success");
      return;
    }
  }
  saveChange("ドル建終身保険の変更前", "ドル建終身保険を保存しました（" + schedule.length + "行）", data => {
    Object.assign(data.dollarInsurance, {
      policyName: getInputValue("dollar-insurance-policy-name") || "米国ドル建終身保険",
      targetFamilyMemberId: getInputValue("dollar-insurance-target-family"),
      exchangeRate: getInputNumber("dollar-insurance-exchange-rate"),
      memo: getInputValue("dollar-insurance-memo"),
      scheduleText: changed ? scheduleText : policy.scheduleText,
      schedule
    });
  }, { formId: "dollar-insurance-form" });
}

// 解約返戻金推移で表示する返戻率を既存値から取得し、必要な場合だけ表示用に補完します。
function getDollarInsuranceDisplayReturnRate(row) {
  const cashValueUsd = toNumber(row && row.cashValueUsd);
  const cumulativePremiumUsd = toNumber(row && row.cumulativePremiumUsd);
  const rawReturnRate = row ? row.returnRate : null;
  const storedReturnRate = Number(rawReturnRate);
  const hasStoredReturnRate =
    rawReturnRate !== null &&
    rawReturnRate !== undefined &&
    String(rawReturnRate).trim() !== "" &&
    Number.isFinite(storedReturnRate);

  if (hasStoredReturnRate) {
    return Math.max(0, storedReturnRate);
  }

  return cumulativePremiumUsd > 0
    ? Math.max(0, (cashValueUsd / cumulativePremiumUsd) * 100)
    : 0;
}

// 解約返戻金推移用に返戻率を小数1桁で表示します。
function formatDollarInsuranceReturnRate(row) {
  return `${getDollarInsuranceDisplayReturnRate(row).toLocaleString("ja-JP", {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1
  })}%`;
}

// ドル建終身保険の解約返戻金と払込済額を同じUSDスケールで表示します。
function renderDollarInsuranceChart() {
  const chart = getElement("dollar-insurance-chart");

  if (!chart || !lifePlanData) {
    return;
  }

  clearElement(chart);

  const insurance = lifePlanData.dollarInsurance || {};
  const schedule = Array.isArray(insurance.schedule) ? insurance.schedule : [];
  const exchangeRate = toNumber(insurance.exchangeRate);

  if (schedule.length === 0) {
    chart.appendChild(createTextElement("p", "list-meta", "解約返戻金推移データはまだありません。"));
    return;
  }

  const chartList = document.createElement("div");
  const maxComparisonValue = schedule.reduce(function (maxValue, row) {
    return Math.max(
      maxValue,
      toNumber(row.cashValueUsd),
      toNumber(row.cumulativePremiumUsd)
    );
  }, 0);
  const chartMax = maxComparisonValue > 0 ? maxComparisonValue : 1;
  const legend = document.createElement("div");
  const cashLegend = document.createElement("span");
  const premiumLegend = document.createElement("span");

  chartList.className = "chart-list dollar-insurance-chart-list";
  legend.className = "dollar-insurance-chart-legend";
  cashLegend.className = "dollar-insurance-legend-item dollar-insurance-cash-legend";
  premiumLegend.className = "dollar-insurance-legend-item dollar-insurance-premium-legend";
  cashLegend.textContent = "解約返戻金";
  premiumLegend.textContent = "払込済額";
  legend.appendChild(cashLegend);
  legend.appendChild(premiumLegend);
  chart.appendChild(createTextElement("h3", "list-title", "解約返戻金推移"));
  chart.appendChild(legend);

  schedule.forEach(function (row) {
    const chartRow = document.createElement("div");
    const barWrap = document.createElement("div");
    const bar = document.createElement("div");
    const premiumMarker = document.createElement("div");
    const valueArea = document.createElement("div");
    const primaryValue = document.createElement("div");
    const secondaryValue = document.createElement("div");
    const paidValue = document.createElement("span");
    const separator = document.createElement("span");
    const returnRateValue = document.createElement("span");
    const cashValueUsd = toNumber(row.cashValueUsd);
    const cumulativePremiumUsd = toNumber(row.cumulativePremiumUsd);
    const returnRate = getDollarInsuranceDisplayReturnRate(row);
    const cashWidthPercent = Math.max(0, Math.min(100, (cashValueUsd / chartMax) * 100));
    const premiumPositionPercent = Math.max(
      0,
      Math.min(100, (cumulativePremiumUsd / chartMax) * 100)
    );

    chartRow.className = "chart-row dollar-insurance-chart-row";
    chartRow.dataset.cashValueUsd = String(cashValueUsd);
    chartRow.dataset.cumulativePremiumUsd = String(cumulativePremiumUsd);
    chartRow.dataset.returnRate = String(returnRate);
    chartRow.dataset.chartMax = String(chartMax);
    chartRow.dataset.cashWidthPercent = String(cashWidthPercent);
    chartRow.dataset.premiumPositionPercent = String(premiumPositionPercent);
    barWrap.className = "chart-bar-wrap dollar-insurance-bar-wrap";
    barWrap.setAttribute("role", "img");
    barWrap.setAttribute(
      "aria-label",
      `解約返戻金 ${formatUsd(cashValueUsd)}、払込済 ${formatUsd(cumulativePremiumUsd)}`
    );
    bar.className = "chart-bar dollar-insurance-cash-bar";
    bar.style.width = `${cashWidthPercent}%`;
    bar.title = `解約返戻金 ${formatUsd(cashValueUsd)}`;
    premiumMarker.className = "dollar-insurance-premium-marker";
    premiumMarker.style.left = `${premiumPositionPercent}%`;
    premiumMarker.title = `払込済 ${formatUsd(cumulativePremiumUsd)}`;
    bar.setAttribute("aria-hidden", "true");
    premiumMarker.setAttribute("aria-hidden", "true");

    valueArea.className = "chart-value dollar-insurance-chart-value";
    primaryValue.className = "dollar-insurance-chart-primary";
    primaryValue.textContent = `${formatUsd(cashValueUsd)} / ${formatYen(cashValueUsd * exchangeRate)}`;
    secondaryValue.className = "dollar-insurance-chart-secondary";
    paidValue.className = "dollar-insurance-paid-value";
    paidValue.textContent = `払込済 ${formatUsd(cumulativePremiumUsd)}`;
    separator.className = "dollar-insurance-value-separator";
    separator.textContent = "｜";
    returnRateValue.className = "dollar-insurance-return-rate";
    if (returnRate >= 100) {
      returnRateValue.classList.add("is-recovered");
    }
    returnRateValue.textContent = `返戻率 ${formatDollarInsuranceReturnRate(row)}`;
    secondaryValue.appendChild(paidValue);
    secondaryValue.appendChild(separator);
    secondaryValue.appendChild(returnRateValue);
    valueArea.appendChild(primaryValue);
    valueArea.appendChild(secondaryValue);

    chartRow.appendChild(createTextElement("div", "chart-year", `${toNumber(row.age)}歳`));
    barWrap.appendChild(bar);
    barWrap.appendChild(premiumMarker);
    chartRow.appendChild(barWrap);
    chartRow.appendChild(valueArea);
    chartList.appendChild(chartRow);
  });

  chart.appendChild(chartList);
}

// ドル建終身保険セクション全体を描画します。
function renderDollarInsuranceSection() {
  ensureDollarInsuranceSection();
  renderDollarInsuranceSummary();
  renderDollarInsuranceForm();
  renderDollarInsuranceChart();
}

// 表のセルを追加します。
function appendTableCell(row, text, className, isNegative) {
  const cell = document.createElement("td");

  if (className) {
    cell.className = className;
  }

  cell.textContent = text;
  setNegativeClass(cell, Boolean(isNegative));
  row.appendChild(cell);
  return cell;
}

// 表の見出しセルを追加します。
function appendTableHeaderCell(row, text, className) {
  const cell = document.createElement("th");
  cell.scope = "col";
  if (className) {
    cell.className = className;
  }
  cell.textContent = text;
  row.appendChild(cell);
  return cell;
}

// 家族ごとに年齢列を分けた表ヘッダーを作ります。
function renderLifePlanTableHeader(table, family) {
  const tableHead = document.createElement("thead");
  const row = document.createElement("tr");

  appendTableHeaderCell(row, "年");

  if (isTableColumnVisible("familyAges")) {
    family.forEach(function (member) {
      appendTableHeaderCell(row, member.name || "名前未設定");
    });
  }

  appendTableHeaderCell(row, "イベント");

  if (isTableColumnVisible("eventExpenses")) {
    appendTableHeaderCell(row, "イベント支出");
  }

  if (isTableColumnVisible("income")) {
    appendTableHeaderCell(row, lifePlanData.settings.baseDate ? "収入" : "年間収入");
  }

  if (isTableColumnVisible("regularExpenses")) {
    appendTableHeaderCell(row, "通常支出");
  }

  if (isTableColumnVisible("annualBalance")) {
    appendTableHeaderCell(row, lifePlanData.settings.baseDate ? "収支" : "年間収支");
  }

  if (isTableColumnVisible("yearEndAssets")) {
    appendTableHeaderCell(row, lifePlanData.settings.baseDate ? "期首資産" : "年初資産");
    appendTableHeaderCell(row, "年末資産");
  }
  if (isTableColumnVisible("loanPayments")) {
    appendTableHeaderCell(row, "年間通常返済");
    appendTableHeaderCell(row, "うち元金");
    appendTableHeaderCell(row, "繰上返済");
  }

  if (isTableColumnVisible("mortgage")) {
    appendTableHeaderCell(row, lifePlanData.settings.baseDate ? "住宅ローン期首残高" : "住宅ローン年初残高");
    appendTableHeaderCell(row, "住宅ローン年末残高");
    appendTableHeaderCell(row, "住宅ローン年間利息");
  }

  if (isTableColumnVisible("netAssets")) {
    appendTableHeaderCell(row, "純資産見込み");
  }

  if (isTableColumnVisible("dollarInsurance")) {
    appendTableHeaderCell(
      row,
      isCompactLifePlanTable() ? "払込USD" : "ドル建終身 払込累計USD（参考）",
      "dollar-insurance-column dollar-insurance-usd-column"
    );
    appendTableHeaderCell(
      row,
      isCompactLifePlanTable() ? "払込円" : "ドル建終身 払込累計円（総資産外）",
      "dollar-insurance-column dollar-insurance-yen-column"
    );
    appendTableHeaderCell(
      row,
      isCompactLifePlanTable() ? "返戻USD" : "ドル建終身 解約返戻金USD（参考）",
      "dollar-insurance-column dollar-insurance-usd-column"
    );
    appendTableHeaderCell(
      row,
      isCompactLifePlanTable() ? "返戻円" : "ドル建終身 解約返戻金円（総資産外）",
      "dollar-insurance-column dollar-insurance-yen-column"
    );
    appendTableHeaderCell(row, "返戻率", "dollar-insurance-column");
  }

  tableHead.appendChild(row);
  table.appendChild(tableHead);
  return tableHead;
}

// ライフプラン表の tbody を作ります。
function createLifePlanTableBody(table) {
  const tableBody = document.createElement("tbody");
  tableBody.id = "life-plan-table-body";
  table.appendChild(tableBody);
  return tableBody;
}

// ライフプラン表を表示します。
function renderLifePlanTable() {
  const table = getElement("life-plan-table");

  if (!table) {
    return;
  }

  const family = Array.isArray(lifePlanData && lifePlanData.family) ? lifePlanData.family : [];

  clearElement(table);
  table.classList.toggle("life-plan-table-compact", isCompactLifePlanTable());
  renderLifePlanTableHeader(table, family);
  const tableBody = createLifePlanTableBody(table);

  lifePlanResults.forEach(function (result) {
    const row = document.createElement("tr");
    const eventText =
      result.events.length > 0
        ? result.events
            .map(function (event) {
              return event.name;
            })
            .join(" / ")
        : "-";

    if (result.events.length > 0) {
      row.classList.add("event-row");
    }

    const partial = lifePlanData.settings.baseDate && result.year === lifePlanData.settings.baseYear;
    appendTableCell(row, result.year + (partial ? "年 残り収支" : "年"));
    if (isTableColumnVisible("familyAges")) {
      family.forEach(function (member) {
        const ageInfo = result.familyAges.find(function (familyAge) {
          return familyAge.id === member.id;
        });
        const ageText = ageInfo && ageInfo.age !== null ? `${ageInfo.age}歳` : "-";
        appendTableCell(row, ageText);
      });
    }
    appendTableCell(row, eventText);

    if (isTableColumnVisible("eventExpenses")) {
      appendTableCell(row, formatYenForTable(result.eventExpenseTotal), "number-cell");
    }

    if (isTableColumnVisible("income")) {
      appendTableCell(row, formatYenForTable(result.annualIncome), "number-cell");
    }

    if (isTableColumnVisible("regularExpenses")) {
      appendTableCell(row, formatYenForTable(result.regularExpenses), "number-cell");
    }

    if (isTableColumnVisible("annualBalance")) {
      appendTableCell(row, formatYenForTable(result.annualBalance), "number-cell", result.annualBalance < 0);
    }

    if (isTableColumnVisible("yearEndAssets")) {
      appendTableCell(row, formatYenForTable(result.startAssets), "number-cell");
      appendTableCell(row, formatYenForTable(result.endAssets), "number-cell", result.endAssets < 0);
    }

    if (isTableColumnVisible("loanPayments")) {
      appendTableCell(row, formatYenForTable(result.mortgageAnnualPayment), "number-cell");
      appendTableCell(row, formatYenForTable(result.mortgageAnnualPrincipal), "number-cell");
      appendTableCell(row, formatYenForTable(result.mortgagePrepayment), "number-cell");
    }
    if (isTableColumnVisible("mortgage")) {
      appendTableCell(row, formatYenForTable(result.mortgageStartBalance), "number-cell");
      appendTableCell(row, formatYenForTable(result.mortgageEndBalance), "number-cell");
      appendTableCell(row, formatYenForTable(result.mortgageAnnualInterest), "number-cell");
    }

    if (isTableColumnVisible("netAssets")) {
      appendTableCell(row, formatYenForTable(result.estimatedNetAssets), "number-cell", result.estimatedNetAssets < 0);
    }

    if (isTableColumnVisible("dollarInsurance")) {
      appendTableCell(
        row,
        result.dollarInsuranceCumulativePremiumUsd > 0 ? formatUsdForTable(result.dollarInsuranceCumulativePremiumUsd) : "-",
        "number-cell dollar-insurance-table-cell dollar-insurance-column dollar-insurance-usd-column compact-dollar-insurance-cell"
      );
      appendTableCell(
        row,
        result.dollarInsuranceCumulativePremiumJpy > 0 ? formatYenForTable(result.dollarInsuranceCumulativePremiumJpy) : "-",
        "number-cell dollar-insurance-table-cell dollar-insurance-column dollar-insurance-yen-column compact-dollar-insurance-cell"
      );
      appendTableCell(
        row,
        result.dollarInsuranceCashValueUsd > 0 ? formatUsdForTable(result.dollarInsuranceCashValueUsd) : "-",
        "number-cell dollar-insurance-table-cell dollar-insurance-column dollar-insurance-usd-column compact-dollar-insurance-cell"
      );
      appendTableCell(
        row,
        result.dollarInsuranceCashValueJpy > 0 ? formatYenForTable(result.dollarInsuranceCashValueJpy) : "-",
        "number-cell dollar-insurance-table-cell dollar-insurance-column dollar-insurance-yen-column compact-dollar-insurance-cell"
      );
      appendTableCell(row, result.dollarInsuranceReturnRate === null ? "-" :
        formatDollarInsuranceReturnRate({ returnRate: result.dollarInsuranceReturnRate }),
        "number-cell dollar-insurance-column");
    }

    tableBody.appendChild(row);
  });
}

// 年末資産の簡易バーグラフを表示します。
function renderAssetChart() {
  const chart = getElement("asset-chart");

  if (!chart) {
    return;
  }

  clearElement(chart);
  showProvisionalNotice(chart, lifePlanResults[0]);

  const chartList = document.createElement("div");
  const maxPositiveAssets = lifePlanResults.reduce(function (maxValue, result) {
    return Math.max(maxValue, toNumber(result.endAssets));
  }, 0);
  const chartMax = maxPositiveAssets > 0 ? maxPositiveAssets : 1;

  chartList.className = "chart-list";

  lifePlanResults.forEach(function (result) {
    const row = document.createElement("div");
    const barWrap = document.createElement("div");
    const bar = document.createElement("div");
    const rawPercent = (toNumber(result.endAssets) / chartMax) * 100;
    const widthPercent = Math.max(0, Math.min(100, rawPercent));

    row.className = "chart-row";
    barWrap.className = "chart-bar-wrap";
    bar.className = "chart-bar";
    bar.style.width = `${widthPercent}%`;
    setNegativeClass(bar, result.endAssets < 0);

    row.appendChild(createTextElement("div", "chart-year", `${result.year}年`));
    barWrap.appendChild(bar);
    row.appendChild(barWrap);
    row.appendChild(createTextElement("div", "chart-value", formatYen(result.endAssets)));
    chartList.appendChild(row);
  });

  chart.appendChild(chartList);
}

// 日付を YYYY-MM-DD の文字列にします。
function getTodayDateString() {
  const today = new Date();
  const year = today.getFullYear();
  const month = String(today.getMonth() + 1).padStart(2, "0");
  const day = String(today.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

// 補完によって不正値が0や空配列に変わる前に、入力の構造と参照を検査します。
function requireValid(condition, message) {
  if (!condition) throw new Error(message);
}

function checkNumber(value, label, min = 0, max = Number.MAX_SAFE_INTEGER, decimal = false) {
  requireValid(Number.isFinite(value) && value >= min && value <= max &&
    (decimal || Number.isSafeInteger(value)), label + "の数値が不正です");
}

function checkObject(value, label) {
  requireValid(value && typeof value === "object" && !Array.isArray(value), label + "の形式が不正です");
}

// 項目の省略は旧形式で許可し、明示された値の型は検査します。
function checkFields(object, strings, amounts = []) {
  for (const key of strings) {
    if (key in object) requireValid(typeof object[key] === "string", key + "は文字列で指定してください");
  }
  for (const key of amounts) {
    if (key in object) checkNumber(object[key], key);
  }
}

function checkRows(rows, label, withIds = true) {
  requireValid(Array.isArray(rows), label + "は配列で指定してください");
  const ids = new Set();
  for (const row of rows) {
    checkObject(row, label);
    if (withIds) {
      requireValid(typeof row.id === "string" && row.id.trim() && !ids.has(row.id),
        label + "のIDが空または重複しています");
      ids.add(row.id);
    }
    checkFields(row, ["name", "memo"]);
  }
  return ids;
}

function validateInsuranceRows(schedule) {
  checkRows(schedule, "保険の推移", false);
  const ages = new Set();
  const years = new Set();
  for (const row of schedule) {
    checkNumber(row.policyYear, "保険年度", 1, 200);
    checkNumber(row.age, "年齢", 0, 200);
    requireValid(!ages.has(row.age) && !years.has(row.policyYear), "保険の年齢または保険年度が重複しています");
    ages.add(row.age);
    years.add(row.policyYear);
    checkFields(row, ["elapsedPeriod"]);
    for (const key of ["cumulativePremiumUsd", "cashValueUsd", "deathBenefitUsd", "reducedPaidUpInsuranceUsd", "returnRate"]) {
      if (key === "returnRate" && !hasValue(row[key])) continue;
      if (!(key in row) && ["deathBenefitUsd", "reducedPaidUpInsuranceUsd"].includes(key)) continue;
      checkNumber(row[key], key, 0, Number.MAX_SAFE_INTEGER, true);
    }
  }
}

// 同じ検査を旧JSON、補完済みデータ、個別フォームの保存候補に使います。
function validatePlan(data) {
  checkObject(data, "家計データ");
  for (const key of ["settings", "assets", "income", "expenses"]) checkObject(data[key], key);
  const { settings, assets, income, expenses } = data;
  // 空の内訳配列・0円は有効。対応する旧項目も新項目もないブロックとは区別します。
  requireValid(["cashAccounts", "investmentItems", "cash", "investments", "otherAssets"].some(key => key in assets),
    "資産の金額または内訳がありません");
  requireValid(["salary", "bonus", "allowance", "otherIncome"].some(key => key in income), "収入の項目がありません");
  requireValid(["monthlyItems", "annualItems", "livingMonthly", "mortgageMonthly", "insuranceMonthly",
    "educationMonthly", "carMonthly", "otherFixedMonthly", "otherMonthly"].some(key => key in expenses),
    "支出の金額または内訳がありません");
  checkFields(settings, ["memo"]);
  const { startYear, endYear, baseYear = startYear } = settings;
  for (const year of [startYear, endYear, baseYear]) checkNumber(year, "計算年", 1900, 2200);
  const yearError = validateCalculationSettings(startYear, endYear, baseYear);
  requireValid(!yearError, yearError);
  const familyIds = checkRows(data.family, "家族");
  for (const person of data.family) {
    checkFields(person, ["birthDate", "relationship"]);
    const date = person.birthDate;
    requireValid(person.name?.trim() && /^[1-9]\d{3}-\d{2}-\d{2}$/.test(date) &&
      Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0, 10) === date,
      "家族の名前または生年月日が不正です");
  }
  function checkFamily(id, label) {
    requireValid(!hasValue(id) || familyIds.has(id), label + "の対象者が家族に存在しません");
  }
  checkRows(data.events, "イベント");
  for (const event of data.events) {
    checkFields(event, ["category"]);
    checkFamily(event.targetFamilyId, "イベント");
    requireValid(event.name?.trim() && (hasValue(event.scheduledYear) ||
      (event.targetFamilyId && hasValue(event.targetAge))), "イベントの名前または発生条件が不正です");
    if (hasValue(event.scheduledYear)) checkNumber(event.scheduledYear, "予定年", 1900, 2400);
    if (hasValue(event.targetAge)) checkNumber(event.targetAge, "対象者年齢", 0, 200);
    checkNumber(event.amount, "イベント金額", 1);
  }
  checkFields(assets, [], ["cash", "investments", "insurance", "otherAssets", "liabilities", "otherLiabilities"]);
  checkFields(income, [], ["salary", "bonus", "allowance", "otherIncome"]);
  if ("yearlyChanges" in income) {
    checkRows(income.yearlyChanges, "年別収入", false);
    for (const change of income.yearlyChanges) {
      checkNumber(change.year, "収入年", 1900, 2400);
      checkFields(change, [], ["salary", "bonus", "allowance", "otherIncome", "amount"]);
    }
  }
  checkFields(expenses, [], ["livingMonthly", "mortgageMonthly", "insuranceMonthly",
    "educationMonthly", "carMonthly", "otherFixedMonthly", "otherMonthly"]);
  for (const [parent, key] of [[assets, "cashAccounts"], [assets, "investmentItems"],
    [expenses, "monthlyItems"], [expenses, "annualItems"]]) {
    if (!(key in parent)) continue;
    checkRows(parent[key], key);
    for (const item of parent[key]) checkNumber(item.amount, key);
  }
  if ("mortgage" in data) {
    checkObject(data.mortgage, "住宅ローン");
    checkFields(data.mortgage, [], ["currentBalance", "monthlyPayment"]);
    if ("annualInterestRate" in data.mortgage) checkNumber(data.mortgage.annualInterestRate, "住宅ローン金利", 0, 100, true);
  }
  validateProjection(data);
  if (hasValue(assets.otherLiabilities)) {
    requireValid(hasValue(data.mortgage?.currentBalance), "内訳確定済みの住宅ローン残高がありません");
    requireValid(!hasValue(assets.liabilities) || assets.liabilities === calculateLiabilities(data),
      "負債合計と住宅ローン・その他負債の内訳が一致しません");
  }
  if ("dollarInsurance" in data) {
    const policy = data.dollarInsurance;
    checkObject(policy, "ドル建終身保険");
    checkFields(policy, ["policyName", "scheduleText", "memo"]);
    checkFamily(policy.targetFamilyMemberId, "ドル建終身保険");
    if ("enabled" in policy) requireValid(typeof policy.enabled === "boolean", "保険の有効設定が不正です");
    if ("exchangeRate" in policy) checkNumber(policy.exchangeRate, "為替レート", 0, Number.MAX_SAFE_INTEGER, true);
    if ("schedule" in policy) validateInsuranceRows(policy.schedule);
  }
  if ("nisaManagement" in data) {
    const nisa = data.nisaManagement;
    checkObject(nisa, "NISA");
    if ("startYear" in nisa) requireValid(nisa.startYear === NISA_RULES.startYear, "NISA開始年が不正です");
    checkRows(nisa.members, "NISA対象者");
    requireValid(nisa.members.length === 2, "NISA管理枠は2人分必要です");
    const targets = new Set();
    const recordIds = new Set();
    for (const member of nisa.members) {
      requireValid(/^[a-zA-Z0-9_-]+$/.test(member.id) && !(member.id in Object.prototype), "NISA対象者IDが不正です");
      checkFields(member, ["fallbackName"]);
      checkFamily(member.familyMemberId, "NISA");
      if (member.familyMemberId) {
        requireValid(!targets.has(member.familyMemberId), "NISA対象者が重複しています");
        targets.add(member.familyMemberId);
      }
      checkRows(member.records, "NISA年次記録");
      for (const record of member.records) {
        requireValid(!recordIds.has(record.id), "NISA年次記録のIDが重複しています");
        recordIds.add(record.id);
        checkNumber(record.year, "NISA年", NISA_RULES.startYear, 9999);
        for (const key of ["tsumitatePurchaseAmount", "growthPurchaseAmount", "tsumitateSoldBookValue", "growthSoldBookValue"]) {
          checkNumber(record[key], record.year + "年のNISA金額");
        }
      }
      const validation = validateNisaMemberRecords(member.records);
      requireValid(validation.isValid, validation.message);
    }
  }
}

// 元データには触れず、補完の前後と年次計算の結果をすべて点検します。
function preparePlan(input) {
  validatePlan(input);
  const data = ensureDataShape(cloneData(input));
  validatePlan(data);
  const results = calculateLifePlan(data);
  requireValid(results.length === data.settings.endYear - data.settings.startYear + 1, "計算期間が不正です");
  const values = [calculateTotalAssets(data), calculateNetAssets(data)];
  for (const row of results) {
    if (row.annualPlan) values.push(...Object.values(row.annualPlan).filter(v => typeof v === "number"));
    for (const value of Object.values(row)) {
      if (typeof value === "number") values.push(value);
    }
  }
  for (const row of data.dollarInsurance.schedule) {
    values.push(row.cashValueUsd * data.dollarInsurance.exchangeRate,
      row.cumulativePremiumUsd * data.dollarInsurance.exchangeRate, getDollarInsuranceDisplayReturnRate(row));
  }
  requireValid(values.every(value => Number.isFinite(value) && Math.abs(value) <= Number.MAX_SAFE_INTEGER),
    "計算結果が扱える数値の範囲を超えました");
  return { data, results };
}

function parsePlanJson(text) {
  return JSON.parse(text, (key, value) => {
    requireValid(key !== "__proto__" && (typeof value !== "number" || Number.isFinite(value)),
      "JSON内に無効な項目または数値があります");
    return value;
  });
}

// データが壊れているときは入力画面を隠し、サンプルによる上書きを防ぎます。
function renderRecovery() {
  for (const section of document.querySelectorAll("main > section")) {
    section.hidden = section.id !== "data-management-section";
  }
  document.querySelector(".main-tabs").hidden = true;
  getElement("more-heading").hidden = true;
  getUiState().collapsedSections.dataManagement = false;
  renderDataManagement();
  setupCollapsibleSections();
  showMessage("復旧モード：通常保存を停止しています", "error");
}

function renderBackupHistory(container) {
  container.appendChild(createTextElement("h3", "list-title", "バックアップ履歴"));
  container.appendChild(createTextElement("p", "list-memo",
    "変更前のデータを最大10世代保持します。ブラウザデータを削除すると履歴も消えます。重要な変更後はJSONを端末外にも保存してください。"));
  let history;
  try {
    history = readBackups();
  } catch {
    const warning = getElement("storage-alert");
    warning.hidden = false;
    warning.textContent += "バックアップ履歴を読み取れません。上書きせず、現在のデータをJSONで退避してください。";
    return;
  }
  if (!history.length) container.appendChild(createTextElement("p", "list-meta", "履歴はまだありません。"));
  for (const entry of history) {
    const row = document.createElement("div");
    row.className = "backup-history-row";
    row.appendChild(createTextElement("span", "list-meta",
      new Date(entry.savedAt).toLocaleString("ja-JP") + "　" + entry.reason));
    const restore = createTextElement("button", "secondary-button small-button", "復元");
    restore.type = "button";
    restore.addEventListener("click", () => {
      replacePlan(entry.data, "バックアップの復元", "バックアップを復元しました");
    });
    row.appendChild(restore);
    container.appendChild(row);
  }
}

// 復旧中は読み込みに失敗した原文をそのまま取り出せるようにします。
function backupText() {
  return recoveryMessage ? storedText : JSON.stringify(lifePlanData, null, 2);
}

// データ管理の操作と履歴を描画します。
function renderDataManagement() {
  const dataManagementSection = getElement("data-management-section");

  if (!dataManagementSection) {
    return;
  }

  let extraArea = getElement("data-management-extra");

  if (!extraArea) {
    extraArea = document.createElement("div");
    extraArea.id = "data-management-extra";
    dataManagementSection.appendChild(extraArea);
  }

  clearElement(extraArea);

  const save = getElement("save-data-button");
  save.textContent = "確定済みデータを保存";
  save.disabled = Boolean(recoveryMessage);
  getElement("reset-data-button").disabled = Boolean(recoveryMessage);
  // データ管理が閉じていても復旧が必要な状態を隠さない。
  const warning = getElement("storage-alert");
  warning.textContent = recoveryMessage;
  warning.hidden = !recoveryMessage;
  const description = createTextElement("p", "list-meta",
    "各フォームで確定した内容だけを保存・出力します。JSONの読み込みでデータを復元できます。");
  const buttonRow = document.createElement("div");
  const exportButton = document.createElement("button");
  const showBackupButton = document.createElement("button");
  const copyBackupButton = document.createElement("button");
  const backupToggleButton = document.createElement("button");
  const importInput = document.createElement("input");
  const backupPanel = document.createElement("div");
  const backupTextArea = document.createElement("textarea");
  const backupPanelConfig = getFormPanelConfig("backupText");

  buttonRow.className = "button-row";
  exportButton.type = "button";
  exportButton.id = "export-json-button";
  exportButton.className = "secondary-button";
  exportButton.textContent = "JSONエクスポート";
  exportButton.addEventListener("click", exportJson);

  showBackupButton.type = "button";
  showBackupButton.id = "show-backup-text-button";
  showBackupButton.className = "secondary-button";
  showBackupButton.textContent = "バックアップ文字列を表示";
  showBackupButton.addEventListener("click", showBackupText);

  copyBackupButton.type = "button";
  copyBackupButton.id = "copy-backup-text-button";
  copyBackupButton.className = "secondary-button";
  copyBackupButton.textContent = "バックアップ文字列をコピー";
  copyBackupButton.addEventListener("click", copyBackupText);

  backupToggleButton.type = "button";
  backupToggleButton.id = backupPanelConfig.buttonId;
  backupToggleButton.className = "form-toggle-button secondary-button";
  backupToggleButton.addEventListener("click", function () {
    toggleFormPanel("backupText");
  });

  importInput.type = "file";
  importInput.id = "import-json-input";
  importInput.accept = "application/json,.json";
  importInput.addEventListener("change", function (event) {
    const file = event.target && event.target.files ? event.target.files[0] : null;
    importJson(file);
    event.target.value = "";
  });

  backupTextArea.id = "backup-json-text";
  backupTextArea.rows = 12;
  backupTextArea.readOnly = true;
  backupTextArea.style.width = "100%";
  backupTextArea.style.marginTop = "12px";
  backupTextArea.setAttribute("aria-label", "バックアップ文字列");

  backupPanel.id = backupPanelConfig.panelId;
  backupPanel.className = "form-panel";
  backupPanel.appendChild(backupTextArea);

  buttonRow.appendChild(exportButton);
  buttonRow.appendChild(showBackupButton);
  buttonRow.appendChild(copyBackupButton);
  buttonRow.appendChild(backupToggleButton);
  buttonRow.appendChild(importInput);
  extraArea.appendChild(description);
  extraArea.appendChild(buttonRow);
  extraArea.appendChild(backupPanel);
  if (recoveryMessage) {
    exportButton.textContent = "破損した原文を取り出す";
    exportButton.disabled = showBackupButton.disabled = copyBackupButton.disabled = storedText === null;
    importInput.disabled = storedText === null;
  }
  renderBackupHistory(extraArea);
  applyFormPanelState("backupText");
}

// iPhone Safari などでファイル保存が見つからない場合に、JSON文字列を画面へ表示します。
function showBackupText() {
  const backupTextArea = getElement("backup-json-text");

  if (!backupTextArea) {
    showMessage("バックアップ文字列の表示領域が見つかりません", "error");
    return;
  }

  try {
    backupTextArea.value = backupText();
    openFormPanel("backupText");
    backupTextArea.focus();
    showMessage("バックアップ文字列を表示しました", "success");
  } catch (error) {
    console.warn("バックアップ文字列の表示に失敗しました。", error);
    showMessage("バックアップ文字列の表示に失敗しました", "error");
  }
}

// バックアップ文字列をクリップボードへコピーします。
function copyBackupText() {
  const backupTextArea = getElement("backup-json-text");

  if (!backupTextArea) {
    showMessage("バックアップ文字列の表示領域が見つかりません", "error");
    return;
  }

  if (!backupTextArea.value) {
    showBackupText();
  }

  const backupText = backupTextArea.value;

  openFormPanel("backupText");
  backupTextArea.focus();
  backupTextArea.select();

  if (typeof backupTextArea.setSelectionRange === "function") {
    backupTextArea.setSelectionRange(0, backupText.length);
  }

  if (
    typeof navigator !== "undefined" &&
    navigator.clipboard &&
    typeof navigator.clipboard.writeText === "function"
  ) {
    navigator.clipboard.writeText(backupText)
      .then(function () {
        showMessage("バックアップ文字列をコピーしました", "success");
      })
      .catch(function (error) {
        console.warn("バックアップ文字列のコピーに失敗しました。", error);
        showMessage("手動で全選択してコピーしてください", "error");
      });
    return;
  }

  try {
    if (typeof document.execCommand === "function" && document.execCommand("copy")) {
      showMessage("バックアップ文字列をコピーしました", "success");
      return;
    }
  } catch (error) {
    console.warn("バックアップ文字列のコピーに失敗しました。", error);
  }

  showMessage("手動で全選択してコピーしてください", "error");
}

// 現在のデータをJSONファイルとして書き出します。
function exportJson() {
  try {
    const jsonText = backupText();
    const blob = new Blob([jsonText], {
      type: "application/json"
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");

    link.href = url;
    link.download = (recoveryMessage ? "life-plan-recovery-" : "life-plan-backup-") + getTodayDateString() + ".json";

    if (document.body) {
      document.body.appendChild(link);
    }

    link.click();

    if (typeof link.remove === "function") {
      link.remove();
    }

    URL.revokeObjectURL(url);
    showMessage("JSONをエクスポートしました", "success");
  } catch (error) {
    console.warn("JSONエクスポートに失敗しました。", error);
    showMessage("JSONエクスポートに失敗しました", "error");
  }
}

// JSONファイルからデータを読み込みます。
function importJson(file) {
  if (!file) {
    return;
  }

  try {
    const reader = new FileReader();

    reader.onload = function () {
      try {
        replacePlan(parsePlanJson(reader.result), "JSONインポート", "JSONをインポートしました");
      } catch (error) {
        reportSaveError(error);
      }
    };

    reader.onerror = function (error) {
      console.warn("JSONファイルの読み込みに失敗しました。", error);
      showMessage("JSONインポートに失敗しました", "error");
    };

    reader.readAsText(file);
  } catch (error) {
    console.warn("JSONインポートに失敗しました。", error);
    showMessage("JSONインポートに失敗しました", "error");
  }
}

// 描画関数を安全に実行します。
function runRenderStep(renderFunction, name) {
  try {
    renderFunction();
  } catch (error) {
    if (applyingSave) throw error;
    console.warn(`${name} の描画に失敗しました。`, error);
  }
}

// 画面全体を再描画します。
function renderAll(results) {
  lifePlanResults = results || calculateLifePlan(lifePlanData);
  for (const section of document.querySelectorAll("main > section")) section.hidden = false;
  runRenderStep(renderDashboard, "ダッシュボード");
  runRenderStep(renderCalculationSettingsSection, "計算設定");
  runRenderStep(renderFamilyList, "家族一覧");
  runRenderStep(renderFamilyForm, "家族追加・編集フォーム");
  runRenderStep(renderEventList, "イベント一覧");
  runRenderStep(renderEventForm, "イベント追加フォーム");
  runRenderStep(renderFinanceSummaries, "資産・収入・支出サマリー");
  runRenderStep(renderFinanceForm, "資産・収入・支出編集フォーム");
  runRenderStep(renderBalanceHistory, "資産推移・履歴");
  runRenderStep(renderNisaSection, "NISA枠管理");
  runRenderStep(renderMortgageScheduleSection, "住宅ローン残高推移");
  runRenderStep(renderDollarInsuranceSection, "ドル建終身保険");
  runRenderStep(renderTableDisplaySettings, "ライフプラン表表示設定");
  runRenderStep(renderLifePlanTable, "ライフプラン表");
  runRenderStep(renderAssetChart, "年末資産グラフ");
  runRenderStep(renderDataManagement, "データ管理");
  runRenderStep(setupCollapsibleSections, "セクション開閉");
  runRenderStep(refreshScreens, "画面切替・年別表示");
}

// 古い再描画入口を残し、renderAll に処理を集約します。
function renderApp() {
  renderAll();
}

// アプリを初期化します。
function initApp() {
  lifePlanData = loadData();
  lifePlanUiState = loadUiState();
  setupNavigation();
  document.addEventListener("beforeinput", handleWideNumber);
  document.addEventListener("paste", handleWideNumber);
  getElement("save-data-button").addEventListener("click", saveData);
  getElement("reset-data-button").addEventListener("click", resetData);
  const notice = createTextElement("p", "", "");
  notice.id = "draft-notice";
  notice.setAttribute("role", "status");
  getElement("app-message").before(notice);
  document.addEventListener("input", trackDraft);
  document.addEventListener("change", trackDraft);
  window.addEventListener("beforeunload", event => {
    if (!getDrafts().length) return;
    event.preventDefault();
    event.returnValue = "";
  });
  window.addEventListener("storage", event => {
    if ((event.key === getStorageKey() || event.key === null) && event.newValue !== storedText) {
      showMessage("別のタブでデータが更新されました。入力を控えて再読み込みしてください。", "error");
    }
  });
  if (recoveryMessage) renderRecovery();
  else renderAll();
}

// HTML の読み込みが終わってからアプリを起動します。
document.addEventListener("DOMContentLoaded", initApp);
