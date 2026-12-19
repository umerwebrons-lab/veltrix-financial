import type { Metadata } from "next";
import { ButtonLink } from "@/components/ui/primitives";
import { Problem } from "@/components/ui/Problem";

export const metadata: Metadata = { title: "Page not found" };

export default function NotFound() {
  return (
    <Problem title="Page not found" body="It may have been deleted, or the link may be wrong.">
      <ButtonLink href="/">Go to the dashboard</ButtonLink>
    </Problem>
  );
}
