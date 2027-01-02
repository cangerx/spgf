import { useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Loader2 } from "lucide-react";
import { platformLogin, platformRegister, setPlatformToken, syncPlatformChannel, type LoginResult } from "@workbench/services/platform";

export default function LoginPage() {
    const navigate = useNavigate();
    const [params] = useSearchParams();
    const [mode, setMode] = useState<"login" | "register">("login");
    const [account, setAccount] = useState("");
    const [password, setPassword] = useState("");
    const [nickname, setNickname] = useState("");
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");

    const redirect = params.get("redirect") || "/";

    const submit = async (event: FormEvent) => {
        event.preventDefault();
        if (busy) return;
        setError("");
        if (!account.trim() || !password) { setError("请输入账号和密码"); return; }
        setBusy(true);
        try {
            const result: LoginResult = mode === "login"
                ? await platformLogin(account.trim(), password)
                : await platformRegister({ account: account.trim(), password, nickname: nickname.trim() || undefined });
            setPlatformToken(result.token);
            await syncPlatformChannel();
            navigate(redirect, { replace: true });
        } catch (e) {
            setError(e instanceof Error ? e.message : "操作失败，请稍后重试");
        } finally {
            setBusy(false);
        }
    };

    return <div className="flex min-h-dvh flex-col items-center justify-center bg-background px-4">
        <div className="w-full max-w-sm">
            <div className="mb-8 flex flex-col items-center gap-3">
                <span className="size-10 bg-current" style={{ mask: "url(/logo.svg) center / contain no-repeat" }} />
                <h1 className="text-xl font-semibold tracking-tight">视频工坊</h1>
                <p className="text-sm text-muted-foreground">{mode === "login" ? "登录后开始创作" : "注册新账号"}</p>
            </div>
            <form onSubmit={submit} className="flex flex-col gap-3">
                <input
                    value={account}
                    onChange={(e) => setAccount(e.target.value)}
                    placeholder={mode === "login" ? "用户名 / 手机号 / 邮箱" : "用户名、手机号或邮箱"}
                    autoComplete="username"
                    className="h-10 w-full rounded-lg border border-border bg-transparent px-3 text-sm outline-none focus:border-foreground/40"
                />
                <input
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="密码"
                    type="password"
                    autoComplete={mode === "login" ? "current-password" : "new-password"}
                    className="h-10 w-full rounded-lg border border-border bg-transparent px-3 text-sm outline-none focus:border-foreground/40"
                />
                {mode === "register" && <input
                    value={nickname}
                    onChange={(e) => setNickname(e.target.value)}
                    placeholder="昵称（可选）"
                    className="h-10 w-full rounded-lg border border-border bg-transparent px-3 text-sm outline-none focus:border-foreground/40"
                />}
                {error && <p className="text-sm text-destructive">{error}</p>}
                <button type="submit" disabled={busy} className="mt-2 inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-foreground text-sm font-medium text-background disabled:opacity-60">
                    {busy && <Loader2 className="size-4 animate-spin" />}
                    {mode === "login" ? "登录" : "注册"}
                </button>
            </form>
            <button
                type="button"
                onClick={() => { setMode(mode === "login" ? "register" : "login"); setError(""); }}
                className="mt-4 w-full text-center text-sm text-muted-foreground hover:text-foreground"
            >
                {mode === "login" ? "没有账号？注册一个" : "已有账号？去登录"}
            </button>
            <Link to="/" className="mt-6 block text-center text-xs text-muted-foreground hover:text-foreground">先逛逛，返回首页</Link>
        </div>
    </div>;
}
