"use client";
import { Button, ButtonLink } from "@/components/ui/primitives";
import { Problem } from "@/components/ui/Problem";

export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <Problem title="This page couldn't be loaded" body={`Try again. If it keeps happening, tell your administrator${error.digest ? ` and give them this reference: ${error.digest}` : ""}.`}>
      <Button onClick={reset}>Try again</Button>
      <ButtonLink href="/" variant="secondary">Go to the dashboard</ButtonLink>
    </Problem>
  );
}
