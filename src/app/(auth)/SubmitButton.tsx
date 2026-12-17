"use client";
import { useFormStatus } from "react-dom";
import { Button } from "@/components/ui/primitives";

export function SubmitButton({ children, pendingLabel }: { children: React.ReactNode; pendingLabel: string }) {
  const { pending } = useFormStatus();
  return <Button type="submit" className="w-full" disabled={pending}>{pending ? pendingLabel : children}</Button>;
}
