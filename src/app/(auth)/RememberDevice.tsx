export function RememberDevice() {
  return (
    <label className="flex cursor-pointer items-start gap-2.5 text-[13.5px] text-ink-2">
      <input type="checkbox" name="remember" className="mt-0.5 size-4 accent-primary" />
      <span>Remember this device for 30 days<span className="block text-[12.5px] text-muted">You&apos;ll only need your password here. Don&apos;t use it on a shared computer.</span></span>
    </label>
  );
}
