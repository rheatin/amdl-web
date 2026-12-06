export function Brand({ href = "/" }: { href?: string }) {
  return (
    <a className="flex items-center gap-2" href={href || "/"}>
      <span
        aria-hidden
        className="grid h-9 w-9 place-items-center rounded-xl bg-gradient-to-br from-indigo-400 to-violet-600 shadow-[inset_0_1px_0_rgba(255,255,255,.35)]"
      >
        <svg viewBox="0 0 24 24" className="h-5 w-5 fill-none stroke-[#0a0b10] stroke-[2.2]" strokeLinecap="round">
          <circle cx="8" cy="17" r="3" fill="#0a0b10" stroke="none" />
          <path d="M11 17V6l7 2" />
        </svg>
      </span>
      <span className="hidden text-[15px] font-semibold tracking-tight sm:block">amdl-web</span>
    </a>
  );
}
