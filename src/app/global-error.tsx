"use client";
import "./globals.css";
import { Button } from "@/components/ui/primitives";
import { Problem } from "@/components/ui/Problem";

/** Last resort: the layout itself failed, for example because the database can't be reached. */
export default function GlobalError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="en">
      <body className="min-h-dvh bg-canvas">
        <title>Veltrix</title>
        <Problem title="Veltrix can't be reached right now" body="Wait a moment and try again."><Button onClick={reset}>Try again</Button></Problem>
      </body>
    </html>
  );
}
