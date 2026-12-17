import { Field, Input, Select, Textarea } from "@/components/ui/primitives";
import { Options } from "@/components/forms/options";

export type RefOptions = {
  categories: { id: string; name: string }[]; departments: { id: string; name: string }[];
  costCenters: { id: string; name: string }[]; brands: { id: string; name: string }[];
};

type Details = {
  vendorId?: string; name?: string; description?: string | null; categoryId?: string | null; departmentId?: string | null;
  costCenterId?: string | null; brandId?: string | null; ownerId?: string | null; planName?: string | null; seats?: number | null;
  renewalMode?: string; notes?: string | null;
};

/** Descriptive fields shared by create and edit. Terms and price have their own versioned forms. */
export function SubscriptionDetailsFields({ d = {}, vendors, refs, members }: {
  d?: Details; vendors: { id: string; name: string }[]; refs: RefOptions; members: { id: string; name: string }[];
}) {
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Field label="Vendor" htmlFor="vendorId">
        <Select id="vendorId" name="vendorId" required defaultValue={d.vendorId ?? ""}><Options items={vendors} placeholder="Choose a vendor" /></Select>
      </Field>
      <Field label="Subscription name" htmlFor="name" hint="What your team calls it, e.g. “Design team seats”">
        <Input id="name" name="name" required maxLength={200} defaultValue={d.name} />
      </Field>
      <Field label="Plan" htmlFor="planName">
        <Input id="planName" name="planName" maxLength={120} defaultValue={d.planName ?? ""} placeholder="e.g. Business" />
      </Field>
      <Field label="Seats" htmlFor="seats">
        <Input id="seats" name="seats" type="number" min={0} max={1000000} step={1} defaultValue={d.seats ?? ""} />
      </Field>
      <Field label="Category" htmlFor="categoryId">
        <Select id="categoryId" name="categoryId" defaultValue={d.categoryId ?? ""}><Options items={refs.categories} placeholder="None" /></Select>
      </Field>
      <Field label="Department" htmlFor="departmentId">
        <Select id="departmentId" name="departmentId" defaultValue={d.departmentId ?? ""}><Options items={refs.departments} placeholder="None" /></Select>
      </Field>
      <Field label="Cost center" htmlFor="costCenterId">
        <Select id="costCenterId" name="costCenterId" defaultValue={d.costCenterId ?? ""}><Options items={refs.costCenters} placeholder="None" /></Select>
      </Field>
      <Field label="Brand" htmlFor="brandId">
        <Select id="brandId" name="brandId" defaultValue={d.brandId ?? ""}><Options items={refs.brands} placeholder="None" /></Select>
      </Field>
      <Field label="Owner" htmlFor="ownerId" hint="Gets renewal reminders.">
        <Select id="ownerId" name="ownerId" defaultValue={d.ownerId ?? ""}><Options items={members} placeholder="No owner" /></Select>
      </Field>
      <Field label="Renewal" htmlFor="renewalMode">
        <Select id="renewalMode" name="renewalMode" defaultValue={d.renewalMode ?? "auto"}>
          <option value="auto">Renews automatically</option>
          <option value="manual_approval">Needs approval before each renewal</option>
        </Select>
      </Field>
      <Field label="Notes" htmlFor="notes" className="sm:col-span-2">
        <Textarea id="notes" name="notes" maxLength={4000} defaultValue={d.notes ?? ""} />
      </Field>
    </div>
  );
}
