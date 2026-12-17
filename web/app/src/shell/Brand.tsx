export function Brand({ href = "/" }: { href?: string }) {
  return (
    <a className="brand-link" href={href || "/"}>
      <span aria-hidden className="brand-mark">
        <svg viewBox="0 0 24 24" className="h-[22px] w-[22px] fill-none stroke-[#17110a] stroke-[2.4]" strokeLinecap="round">
          <circle cx="8" cy="17" r="3" fill="#17110a" stroke="none" />
          <path d="M11 17V6l7 2" />
        </svg>
      </span>
      <span className="brand-copy">
        <span className="brand-name">amdl-web</span>
        <span className="brand-sub">MUSIC STUDIO</span>
      </span>
    </a>
  );
}
