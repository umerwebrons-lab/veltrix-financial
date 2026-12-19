"use client";
import { useRouter } from "next/navigation";
import { Select } from "@/components/ui/primitives";

/** Lets a super admin see which parts of the dashboard each access level gets. */
export function ViewAs({ value, roles }: { value: string; roles: { value: string; label: string }[] }) {
  const router = useRouter();
  return (
    <label className="flex items-center gap-2 text-[13px] whitespace-nowrap text-muted">View as
      <Select value={value} onChange={(e) => router.push(e.target.value === "owner" ? "/" : `/?as=${e.target.value}`)} className="w-44">{roles.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}</Select>
    </label>
  );
}
