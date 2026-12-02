import { useCallback, useEffect, useState, type ReactNode } from "react";
import { LockKey } from "@phosphor-icons/react";
import { ApiError, api } from "./api";
import { Button } from "./components/ui";

type AuthStatus = { pinSet: boolean; authenticated: boolean };

/** 口令门禁：没设口令时直接放行；设了口令就要先登录才挂载整个工作台。 */
export function AuthGate({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<AuthStatus | null>(null);
  const [pin, setPin] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setStatus(await api.authStatus());
    } catch {
      setStatus({ pinSet: false, authenticated: true });
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    const handler = () => setStatus((current) => (current ? { ...current, authenticated: false } : current));
    window.addEventListener("muzi:unauthorized", handler);
    return () => window.removeEventListener("muzi:unauthorized", handler);
  }, []);

  if (!status) return <div className="auth-screen"><span className="auth-hint">正在打开…</span></div>;
  if (status.authenticated) return <>{children}</>;

  const settingUp = !status.pinSet;

  const submit = async () => {
    setError("");
    if (!/^\d{4,8}$/.test(pin)) {
      setError("口令要 4 到 8 位数字");
      return;
    }
    if (settingUp && pin !== confirm) {
      setError("两次输入的口令不一样");
      return;
    }
    setBusy(true);
    try {
      if (settingUp) await api.authSetup(pin);
      else await api.authLogin(pin);
      setStatus({ pinSet: true, authenticated: true });
      setPin("");
      setConfirm("");
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : "操作失败，请重试");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth-screen">
      <form
        className="auth-card"
        onSubmit={(event) => { event.preventDefault(); void submit(); }}
      >
        <div className="auth-icon"><LockKey size={22} weight="bold" /></div>
        <h1>{settingUp ? "给你的工作台设个口令" : "输入口令"}</h1>
        <p>{settingUp ? "这个口令以后在手机和电脑上都要用，忘了只能到服务器上重置。" : "口令正确就会记住这台设备，30 天内不用重复输入。"}</p>

        <label className="auth-field">
          <span>{settingUp ? "设置口令" : "口令"}</span>
          <input
            type="password"
            inputMode="numeric"
            autoComplete={settingUp ? "new-password" : "current-password"}
            autoFocus
            value={pin}
            maxLength={8}
            placeholder="4~8 位数字"
            onChange={(event) => setPin(event.target.value.replace(/\D/g, ""))}
          />
        </label>

        {settingUp ? (
          <label className="auth-field">
            <span>再输一次</span>
            <input
              type="password"
              inputMode="numeric"
              autoComplete="new-password"
              value={confirm}
              maxLength={8}
              placeholder="再输一次确认"
              onChange={(event) => setConfirm(event.target.value.replace(/\D/g, ""))}
            />
          </label>
        ) : null}

        {error ? <p className="auth-error" role="alert">{error}</p> : null}

        <Button type="submit" loading={busy}>{settingUp ? "设好并进入" : "进入工作台"}</Button>
      </form>
    </div>
  );
}
