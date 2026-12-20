export function toMilliseconds(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return null;
  return number < 1_000_000_000_000 ? Math.round(number * 1000) : Math.round(number);
}

// Pocket Option history events carry the symbol once on the parent object,
// while individual history items may contain only [timestamp, price].
export function rowsFromPayload(payload, inheritedSymbol = null) {
  if (Array.isArray(payload)) {
    if (payload.length >= 3 && typeof payload[0] === "string") return [payload];
    if (
      inheritedSymbol
      && payload.length === 2
      && Number.isFinite(Number(payload[0]))
      && Number.isFinite(Number(payload[1]))
    ) {
      return [[inheritedSymbol, payload[0], payload[1]]];
    }
    return payload.flatMap((item) => rowsFromPayload(item, inheritedSymbol));
  }
  if (!payload || typeof payload !== "object") return [];
  const object = payload;
  const symbol = object.symbol ?? object.asset ?? inheritedSymbol;
  const time = object.time ?? object.timestamp ?? object.t;
  const price = object.price ?? object.close ?? object.value;
  const rows = [];
  if (typeof symbol === "string" && time !== undefined && price !== undefined) {
    rows.push([symbol, time, price, object.volume ?? object.v]);
  }
  for (const key of ["data", "history", "candles"]) {
    if (Array.isArray(object[key])) rows.push(...rowsFromPayload(object[key], symbol));
  }
  return rows;
}

export function inferClockOffsetMs(payload, options = {}) {
  const now = Number(options.now ?? Date.now());
  const symbols = options.symbols ?? [];
  const offsets = rowsFromPayload(payload)
    .filter((row) => symbols.length === 0 || symbols.includes(String(row[0] ?? "")))
    .map((row) => toMilliseconds(row[1]))
    .filter((timestamp) => timestamp !== null)
    .map((timestamp) => timestamp - now)
    .filter((offset) => {
      const rounded = Math.round(offset / 900_000) * 900_000;
      return Math.abs(offset) >= 1_800_000
        && Math.abs(offset) <= 50_400_000
        && Math.abs(offset - rounded) <= 5_000;
    })
    .sort((a, b) => a - b);
  if (offsets.length === 0) return null;
  return Math.round(offsets[Math.floor(offsets.length / 2)] / 900_000) * 900_000;
}
export function normalizeRows(payload, options = {}) {
  const symbols = options.symbols ?? [];
  const clockOffsetMs = Number(options.clockOffsetMs ?? 0);
  const now = Number(options.now ?? Date.now());
  const normalized = [];
  for (const row of rowsFromPayload(payload)) {
    const symbol = String(row[0] ?? "");
    const timestamp = toMilliseconds(row[1]);
    const price = Number(row[2]);
    if (!/^[A-Z]{6}_otc$/.test(symbol) || !symbols.includes(symbol) || timestamp === null || !Number.isFinite(price) || price <= 0) continue;
    const adjustedTime = timestamp - clockOffsetMs;
    if (adjustedTime > now + 5_000 || now - adjustedTime > 60_000) continue;
    const volume = Number(row[3]);
    normalized.push({
      symbol,
      timestamp: adjustedTime,
      price,
      ...(Number.isFinite(volume) && volume >= 0 ? { volume } : {}),
      source: "pocket-option-ws",
    });
  }
  return normalized;
}
