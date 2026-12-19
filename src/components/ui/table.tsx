import { cn } from "@/lib/utils";

export function Table({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    // Positioned, so hidden labels inside scroll with the table instead of widening the page.
    <div className="relative overflow-x-auto">
      <table className={cn("w-full border-collapse text-[13.5px]", className)}>{children}</table>
    </div>
  );
}
export function Th({ children, align = "left", className }: { children?: React.ReactNode; align?: "left" | "right"; className?: string }) {
  return (
    <th scope="col" className={cn("border-b border-line bg-canvas/60 px-4 py-2.5 text-[12.5px] font-medium text-muted", align === "right" ? "text-right" : "text-left", className)}>
      {children}
    </th>
  );
}
export function Td({ children, align = "left", className }: { children?: React.ReactNode; align?: "left" | "right"; className?: string }) {
  return <td className={cn("border-b border-line-soft px-4 py-3 align-middle", align === "right" && "text-right num", className)}>{children}</td>;
}
export function Tr({ children, className }: { children: React.ReactNode; className?: string }) {
  return <tr className={cn("transition-colors hover:bg-canvas", className)}>{children}</tr>;
}
