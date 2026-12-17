import { Wordmark } from "@/components/ui/primitives";

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col bg-canvas">
      <header className="px-8 py-6"><Wordmark /></header>
      <main className="flex flex-1 items-start justify-center px-4 pt-[8vh] pb-16">
        <div className="w-full max-w-[400px]">{children}</div>
      </main>
      <footer className="px-8 py-6 text-[12.5px] text-faint">Access is by invitation only. Ask your finance administrator for an invite.</footer>
    </div>
  );
}
