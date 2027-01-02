import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { CircleUserRound, LogOut, Wallet } from "lucide-react";
import { getPlatformToken, platformMe, setPlatformToken, syncPlatformChannel, type PlatformUser } from "@workbench/services/platform";

/**
 * 顶栏右侧的平台账号状态：未登录显示「登录」，已登录显示昵称与退出。
 */
export function PlatformAccount() {
    const [user, setUser] = useState<PlatformUser | null>(null);
    const [token, setToken] = useState(getPlatformToken());

    useEffect(() => {
        if (!token) { setUser(null); return; }
        platformMe().then(setUser).catch(() => setUser(null));
    }, [token]);

    if (!token) {
        return <Link to="/login" data-slot="platform-account" className="inline-flex shrink-0 items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium hover:bg-accent hover:text-accent-foreground">
            <CircleUserRound className="size-4" />登录
        </Link>;
    }

    const logout = () => {
        setPlatformToken("");
        void syncPlatformChannel();
        setToken("");
        location.href = "/";
    };

    return <div data-slot="platform-account" className="inline-flex shrink-0 items-center gap-1 text-xs">
        <Link to="/wallet" aria-label="我的钱包" title="我的钱包" className="inline-flex items-center gap-1 rounded-md p-1 hover:bg-accent sm:px-2">
            <Wallet className="size-4" /><span className="hidden sm:inline">钱包</span>
        </Link>
        <span className="hidden items-center gap-1.5 px-2 py-1 font-medium sm:inline-flex" title={user?.nickname || ""}>
            <CircleUserRound className="size-4" />
            <span className="max-w-24 truncate">{user?.nickname || user?.username || "已登录"}</span>
            {user?.memberTier ? <span className="rounded bg-accent px-1 text-[10px] text-muted-foreground">{user.memberTier.name}</span> : null}
        </span>
        <button type="button" onClick={logout} className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-muted-foreground hover:bg-accent hover:text-accent-foreground" title="退出登录">
            <LogOut className="size-3.5" />
        </button>
    </div>;
}
