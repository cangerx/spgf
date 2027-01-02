import { useCallback, useEffect, useState } from "react";
import { Navigate, useLocation, useNavigate } from "react-router-dom";
import { ArrowDownLeft, ArrowUpRight, RefreshCw, WalletCards } from "lucide-react";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import {
    getPlatformToken, loadWallet, paymentConfig, paymentOrder, paymentOrders, PlatformLoginRequired,
    type PaymentOrder, type Wallet, type WalletEntry,
} from "@workbench/services/platform";
import Recharge, { methods } from "./recharge";

const kinds: Record<string, string> = {
    epay: "在线充值", epay_bonus: "充值赠送", manual: "人工充值", reverse: "充值冲正",
    hold: "生成预占", settle: "生成结算", release: "预占返还",
};
const money = new Intl.NumberFormat("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 4 });
const time = (date: string) => new Date(date).toLocaleString("zh-CN", { hour12: false });
const loginPath = (id: string) => "/login?redirect=" + encodeURIComponent(id ? "/wallet?out_trade_no=" + encodeURIComponent(id) : "/wallet");

function EntryRow({ entry }: { entry: WalletEntry }) {
    const { task, kind, amount } = entry;
    const incoming = Number(amount) > 0;
    const Icon = incoming ? ArrowDownLeft : ArrowUpRight;
    return <li className="flex items-center gap-3 py-4">
        <Icon aria-hidden className={`size-8 shrink-0 rounded-full p-2 ${incoming ? "bg-emerald-500/10 text-emerald-600" : "bg-muted"}`} />
        <div className="min-w-0 flex-1">
            <div className="break-words font-medium">{kinds[kind] ?? kind} {task?.modelKey}</div>
            {kind === "settle" && task?.charged != null && <p className="text-xs">实际消费 ¥{money.format(Number(task.charged))}</p>}
            {kind === "hold" && task?.billingState === "review" && <p className="text-xs">等待复核</p>}
            <p className="mt-1 text-xs text-muted-foreground">{time(entry.createdAt)}</p>
            {task && <p className="break-all text-xs text-muted-foreground">{task.id}</p>}
        </div>
        <div className="text-right tabular-nums">
            <p className={incoming ? "font-semibold text-emerald-600 dark:text-emerald-400" : "font-semibold"}>{incoming ? "+" : ""}{money.format(Number(amount))}</p>
            <p className="mt-1 text-xs text-muted-foreground">余额 ¥{money.format(Number(entry.balanceAfter))}</p>
        </div>
    </li>;
}

function OrderRow({ order }: { order: PaymentOrder }) {
    return <li className="flex items-center justify-between gap-3 py-4">
        <div className="min-w-0">
            <p className="font-medium">{order.planName} · {methods[order.type]}</p>
            <p className="mt-1 text-xs text-muted-foreground">{time(order.createdAt)}</p>
            <p className="break-all text-xs text-muted-foreground">{order.id}</p>
        </div>
        <div className="shrink-0 text-right">
            <p className="font-semibold">¥{order.amount}{Number(order.bonus) > 0 && ` + 赠 ¥${order.bonus}`}</p>
            <p className="mt-1 text-xs text-muted-foreground">{order.status === "paid" ? "已到账" : "待支付确认"}</p>
        </div>
    </li>;
}

export default function WalletPage() {
    const { search } = useLocation();
    const navigate = useNavigate();
    const token = getPlatformToken();
    const orderId = new URLSearchParams(search).get("out_trade_no") || "";
    const [orders, setOrders] = useState(Boolean(orderId));
    const [page, setPage] = useState(1);
    const [refresh, setRefresh] = useState(0);
    const [wallet, setWallet] = useState<Wallet>();
    const [config, setConfig] = useState<Awaited<ReturnType<typeof paymentConfig>>>();
    const [list, setList] = useState<Awaited<ReturnType<typeof paymentOrders>>>();
    const [notice, setNotice] = useState("");
    const [failed, setFailed] = useState(false);
    const [busy, setBusy] = useState(true);
    const [error, setError] = useState("");
    const report = useCallback((err: unknown) => {
        if (err instanceof PlatformLoginRequired) navigate(loginPath(orderId), { replace: true });
        else setError(err instanceof Error ? err.message : "加载失败，请刷新重试");
    }, [navigate, orderId]);

    useEffect(() => {
        if (!token) return;
        const ctrl = new AbortController();
        const { signal } = ctrl;
        setBusy(true);
        setError("");
        setFailed(false);
        setNotice("");
        const read = async () => {
            if (orderId) {
                const order = await paymentOrder(orderId, signal).catch((err) => {
                    if (err instanceof PlatformLoginRequired || signal.aborted) throw err;
                    return null;
                });
                if (signal.aborted) return;
                setNotice(!order ? "未能确认该订单，请查看下方充值订单。" : order.status === "paid"
                    ? `充值 ¥${order.amount} 已到账` : "支付结果待确认，请稍后刷新。");
            }
            const [balance, options, history] = await Promise.all([
                loadWallet(orders ? 1 : page, signal), paymentConfig(signal), orders ? paymentOrders(page, signal) : undefined,
            ]);
            if (signal.aborted) return;
            setWallet(balance);
            setConfig(options);
            setList(history);
        };
        void read().catch((err) => { if (!signal.aborted) { setFailed(true); report(err); } })
            .finally(() => { if (!signal.aborted) setBusy(false); });
        return () => ctrl.abort();
    }, [page, orders, refresh, token, orderId, report]);

    if (!token) return <Navigate replace to={loginPath(orderId)} />;
    const total = (orders ? list : wallet)?.total ?? 0;
    const pages = Math.ceil(total / 20);
    return <div className="h-full overflow-y-auto">
        <main className="mx-auto max-w-5xl space-y-6 px-4 py-6 text-sm sm:px-8 sm:py-10">
            <header className="flex items-center justify-between">
                <h1 className="text-2xl font-semibold tracking-tight">我的钱包</h1>
                <Button variant="outline" size="sm" disabled={busy} onClick={() => setRefresh((n) => n + 1)}>
                    <RefreshCw className={busy ? "animate-spin" : ""} />刷新
                </Button>
            </header>
            {error && <p role="alert" className="text-destructive">{error}</p>}
            {notice && <p role="status" className="rounded-xl bg-muted p-4">{notice}</p>}
            <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
                <div className="space-y-5">
                    <section className="rounded-2xl bg-foreground p-6 text-background">
                        <h2 className="flex items-center gap-2 opacity-80"><WalletCards className="size-5" />可用余额（元）</h2>
                        <p className="my-5 break-all text-4xl font-semibold tracking-tight tabular-nums">{wallet ? money.format(Number(wallet.balance)) : "—"}</p>
                        <p className="text-xs opacity-75">生成前预占费用，结算时退回差额，失败后返还。</p>
                    </section>
                    {config && wallet && <section className="rounded-2xl border bg-card p-5">
                        {config.enabled ? <Recharge plans={wallet.plans} payTypes={config.payTypes} onError={report} />
                            : <p className="text-muted-foreground">在线充值暂未开放</p>}
                    </section>}
                </div>
                <section aria-label="账单" className="rounded-2xl border bg-card px-5 pb-3">
                    <div className="flex gap-5 border-b">
                        {["账户流水", "充值订单"].map((label, i) => <button type="button" key={label} aria-pressed={orders === Boolean(i)}
                            className="cursor-pointer border-b-2 border-transparent py-4 font-medium text-muted-foreground aria-pressed:border-foreground aria-pressed:text-foreground"
                            onClick={() => { setPage(1); setOrders(Boolean(i)); }}>{label}</button>)}
                    </div>
                    {busy ? <p className="py-12 text-center text-muted-foreground">正在加载…</p>
                        : failed || !total ? <p className="py-12 text-center text-muted-foreground">{failed ? "账单加载失败，请刷新重试" : orders ? "暂无充值订单" : "暂无账户流水"}</p>
                        : <ul className="divide-y">{orders ? list?.rows.map((order) => <OrderRow key={order.id} order={order} />)
                            : wallet?.rows.map((entry) => <EntryRow key={entry.id} entry={entry} />)}</ul>}
                    {!failed && pages > 1 && <div className="flex items-center justify-end gap-3 border-t pt-3">
                        <Button variant="ghost" size="sm" disabled={busy || page <= 1} onClick={() => setPage(page - 1)}>上一页</Button>
                        <span>{page} / {pages}</span>
                        <Button variant="ghost" size="sm" disabled={busy || page >= pages} onClick={() => setPage(page + 1)}>下一页</Button>
                    </div>}
                </section>
            </div>
        </main>
    </div>;
}
