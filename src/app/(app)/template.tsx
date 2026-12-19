/** Re-mounts on navigation, so each page arrives with one short entrance. */
export default function Template({ children }: { children: React.ReactNode }) {
  return <div className="enter">{children}</div>;
}
