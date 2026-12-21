/** Shown at once while the next page is fetched, so a click always answers. */
export default function Loading() {
  return (
    <div role="status" aria-label="Loading" className="animate-[enter_200ms_ease-out_120ms_backwards]">
      <div className="skeleton h-8 w-64" />
      <div className="skeleton mt-2 h-4 w-96 max-w-full" />
      <div className="mt-7 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">{[0, 1, 2, 3].map((i) => <div key={i} className="skeleton h-[104px] rounded-[10px]" />)}</div>
      <div className="mt-6 grid grid-cols-1 gap-6 xl:grid-cols-[3fr_2fr]"><div className="skeleton h-80 rounded-[10px]" /><div className="skeleton h-80 rounded-[10px]" /></div>
    </div>
  );
}
