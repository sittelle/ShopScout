const storageKey = "shopscout.search.v1";
export const normalized = (value) =>
  value.trim().replace(/\s+/g, " ").toLocaleLowerCase("de");

export function restore() {
  // A session copy is either a pre-upgrade tab or a newer quota fallback.
  for (const name of ["sessionStorage", "localStorage"]) {
    try {
      const data = JSON.parse(window[name].getItem(storageKey));
      if (
        Array.isArray(data?.tabs) &&
        Array.isArray(data.history) &&
        data.tabs.every(
          (t) =>
            t.id &&
            typeof t.submitted === "string" &&
            Array.isArray(t.rows) &&
            t.facets &&
            Array.isArray(t.errors),
        ) &&
        data.history.every((s) => typeof s === "string")
      )
        return data;
    } catch {}
  }
  return { tabs: [], history: [], active: "" };
}

export function snapshot(t) {
  return {
    ...t,
    ...(t.paused ? { paused: false } : {}),
    errors: t.errors
      .filter((e) => e.verification && e.s?.id)
      .map((e) => ({
        verification: true,
        ...(e.diagnostics ? { diagnostics: e.diagnostics } : {}),
        s: { id: e.s.id },
        error: "Manuelle Prüfung erforderlich.",
      })),
    busy: false,
    loadingDetails: 0,
    shopProgress: (t.shopProgress || []).map((shop) => ({
      ...shop,
      status:
        ["waiting", "searching"].includes(shop.status) ||
        (shop.status === "verification" &&
          !t.errors.some((e) => e.verification && e.s?.id === shop.id))
          ? "interrupted"
          : shop.status,
    })),
    partial: !!(
      t.partial ||
      t.busy ||
      t.loadingDetails ||
      t.errors.some((e) => !e.verification)
    ),
  };
}
export function closedSnapshot(t) {
  const saved = snapshot(t);
  return {
    ...saved,
    errors: [],
    partial: saved.partial || saved.errors.length > 0,
    shopProgress: saved.shopProgress.map((shop) =>
      shop.status === "verification"
        ? { ...shop, status: "interrupted", message: "Prüfung beendet" }
        : shop,
    ),
  };
}
export function clearTabs() {
  for (const name of ["sessionStorage", "localStorage"]) {
    try {
      window[name].removeItem(storageKey);
    } catch {}
  }
}
export function persist(data) {
  const tabs = data.tabs.map(snapshot);
  const ordered = [...tabs].sort(
    (a, b) => Number(b.id === data.active) - Number(a.id === data.active),
  );
  let budget = 1800000,
    truncated = false;
  for (const tab of ordered) {
    let size = JSON.stringify(tab.rows).length;
    if (size > budget) {
      // Descriptions can be loaded again, results cannot.
      tab.rows = tab.rows.map(({ description, ...row }) => {
        if (description) delete row.detailStatus;
        return row;
      });
      size = JSON.stringify(tab.rows).length;
    }
    if (size > budget) {
      let used = 0;
      tab.rows = tab.rows.filter(
        (row) => (used += JSON.stringify(row).length + 1) <= budget,
      );
      tab.partial = truncated = true;
      budget -= JSON.stringify(tab.rows).length;
    } else budget -= size;
  }
  const value = JSON.stringify({ ...data, tabs });
  try {
    localStorage.setItem(storageKey, value);
    try {
      sessionStorage.removeItem(storageKey);
    } catch {}
    return truncated;
  } catch {
    const compact = JSON.stringify({
      ...data,
      tabs: tabs.map((t) => ({ ...t, partial: true, rows: [] })),
    });
    try {
      localStorage.setItem(storageKey, compact);
    } catch {}
    try {
      sessionStorage.setItem(storageKey, value);
    } catch {
      try {
        sessionStorage.setItem(storageKey, compact);
      } catch {}
    }
    return true;
  }
}
