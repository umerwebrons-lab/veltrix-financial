"use client";
import { useState } from "react";
import { Field, Input, Select } from "@/components/ui/primitives";

const CYCLES = [
  ["monthly", "Monthly"], ["quarterly", "Quarterly"], ["semiannual", "Every 6 months"], ["annual", "Annually"],
  ["weekly", "Weekly"], ["daily", "Daily"], ["custom", "Custom interval"],
] as const;

export function CycleFields({ cycle = "monthly", unit = "month", count = 1 }: { cycle?: string; unit?: string; count?: number }) {
  const [value, setValue] = useState(cycle);
  return (
    <>
      <Field label="Billing cycle" htmlFor="billingCycle">
        <Select id="billingCycle" name="billingCycle" value={value} onChange={(e) => setValue(e.target.value)}>
          {CYCLES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </Select>
      </Field>
      {value === "custom" ? (
        <div className="grid grid-cols-[90px_1fr] gap-2">
          <Field label="Every" htmlFor="intervalCount">
            <Input id="intervalCount" name="intervalCount" type="number" min={1} max={3660} defaultValue={count} required />
          </Field>
          <Field label="Unit" htmlFor="intervalUnit">
            <Select id="intervalUnit" name="intervalUnit" defaultValue={unit}>
              <option value="day">days</option><option value="week">weeks</option><option value="month">months</option><option value="year">years</option>
            </Select>
          </Field>
        </div>
      ) : <div aria-hidden className="hidden sm:block" />}
    </>
  );
}

export function StatusFields() {
  const [status, setStatus] = useState("active");
  return (
    <>
      <Field label="Status" htmlFor="status">
        <Select id="status" name="status" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="active">Active (paying)</option>
          <option value="trial">Free trial</option>
        </Select>
      </Field>
      {status === "trial" ? (
        <Field label="Trial ends" htmlFor="trialEndDate">
          <Input id="trialEndDate" name="trialEndDate" type="date" required />
        </Field>
      ) : <div aria-hidden className="hidden sm:block" />}
    </>
  );
}
