import { useState } from "react";
import { api } from "../api";
import type { Boot } from "../boot";

type LoginBoot = Extract<Boot, { path: "login" }>;
import { GlassButton } from "../components/liquid-glass/glass-button";
import { GlassInput } from "../components/liquid-glass/glass-input";

export function Login({ boot }: { boot: LoginBoot }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState(boot.error || "");
  const [pending, setPending] = useState(false);

  const firstRun = !!boot.firstRun;

  async function submit() {
    setError("");
    setPending(true);
    try {
      if (firstRun) await api.setup(username, password);
      else await api.login(username, password);
      window.location.assign(boot.base || "/");
    } catch (e) {
      setError(e instanceof Error ? e.message : "登录失败");
      setPending(false);
    }
  }

  return (
    <div className="login-page">
      <div className="login-inner">
        <div className="login-brand">
          <span
            aria-hidden
            className="grid h-14 w-14 place-items-center rounded-2xl bg-gradient-to-br from-indigo-400 to-violet-600 shadow-[inset_0_1px_0_rgba(255,255,255,.35),0_18px_44px_-18px_rgba(46,230,255,.45)]"
          >
            <svg viewBox="0 0 24 24" className="h-7 w-7 fill-none stroke-[#0a0b10] stroke-[2.2]" strokeLinecap="round">
              <circle cx="8" cy="17" r="3" fill="#0a0b10" stroke="none" />
              <path d="M11 17V6l7 2" />
            </svg>
          </span>
          <div className="text-xl font-semibold tracking-tight">amdl-web</div>
          <p className="text-[13px] leading-relaxed text-[var(--muted)]">
            自托管 Apple Music 下载站点
            <br />
            无损 · Dolby Atmos · AAC
          </p>
        </div>

        <div className="login-form-block">
        <h1 className="mb-4 text-center text-2xl font-semibold tracking-tight">
          {firstRun ? "创建管理员账号" : "登录"}
        </h1>

        {firstRun && (
          <p className="mb-4 text-[13px] text-[var(--muted)]">用户名 ≥2 字符，密码 ≥8 位。账号只存在本机。</p>
        )}
        {error && <p className="mb-4 text-[13px] text-[#ff6b8a]">{error}</p>}

        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <label className="block">
            <span className="mb-2 block text-[12px] text-[var(--muted)]">用户名</span>
            <GlassInput
              size="lg"
              className="w-full"
              placeholder="用户名"
              autoComplete="username"
              autoFocus
              value={username}
              onValueChange={setUsername}
              required
              onKeyDown={(e) => {
                if (e.key !== "Enter") return;
                e.preventDefault();
                (e.currentTarget as HTMLInputElement).form?.requestSubmit();
              }}
            />
          </label>
          <label className="block">
            <span className="mb-2 block text-[12px] text-[var(--muted)]">密码</span>
            <GlassInput
              size="lg"
              className="w-full"
              placeholder="密码"
              type="password"
              autoComplete={firstRun ? "new-password" : "current-password"}
              value={password}
              onValueChange={setPassword}
              required
              onKeyDown={(e) => {
                if (e.key !== "Enter") return;
                e.preventDefault();
                (e.currentTarget as HTMLInputElement).form?.requestSubmit();
              }}
            />
          </label>
          <GlassButton
            material="tinted"
            size="lg"
            className="mt-2 h-12 w-full justify-center bg-sky-500 text-white"
            onClick={() => submit()}
          >
            {pending ? "请稍候…" : firstRun ? "创建并登录" : "登录"}
          </GlassButton>
        </form>
        </div>
      </div>
    </div>
  );
}
