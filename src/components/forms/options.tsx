/** <option> lists shared by forms. Rendered on the server. */
export function Options({ items, placeholder }: { items: { id: string; name: string }[]; placeholder?: string }) {
  return (
    <>
      {placeholder !== undefined && <option value="">{placeholder}</option>}
      {items.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
    </>
  );
}

export function CurrencyOptions({ items }: { items: { code: string; name: string }[] }) {
  return <>{items.map((c) => <option key={c.code} value={c.code}>{c.code} ({c.name})</option>)}</>;
}

export const TIMEZONES = (() => {
  try {
    return (Intl as unknown as { supportedValuesOf: (k: string) => string[] }).supportedValuesOf("timeZone");
  } catch {
    return ["UTC"];
  }
})();

export function TimezoneOptions() {
  return <>{["UTC", ...TIMEZONES.filter((t) => t !== "UTC")].map((t) => <option key={t} value={t}>{t.replace(/_/g, " ")}</option>)}</>;
}
