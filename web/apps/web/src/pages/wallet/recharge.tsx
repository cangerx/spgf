import { useEffect, useState, type FormEvent } from "react";
import { Button } from "@infinite-canvas/plugin-sdk/ui/button";
import { Input } from "@infinite-canvas/plugin-sdk/ui/input";
import { createPayment, type PaymentType, type RechargePlan } from "@workbench/services/platform";

export const methods = { alipay: "支付宝", wxpay: "微信支付" };

export default function Recharge({ plans, payTypes, onError }: {
    plans: RechargePlan[];
    payTypes: PaymentType[];
    onError: (error: unknown) => void;
}) {
    const [type, setType] = useState(payTypes[0]);
    const [planId, setPlanId] = useState(plans[0]?.id ?? "");
    const [amount, setAmount] = useState("");
    const [busy, setBusy] = useState(false);
    useEffect(() => {
        const restore = () => setBusy(false);
        window.addEventListener("pageshow", restore);
        return () => window.removeEventListener("pageshow", restore);
    }, []);
    const plan = plans.find((item) => item.id === planId);
    const valid = plan || (/^\d{1,6}(\.\d{1,2})?$/.test(amount) && Number(amount) > 0);

    const submit = async (event: FormEvent) => {
        event.preventDefault();
        if (busy || !valid || !type) return;
        setBusy(true);
        try {
            const { submit } = await createPayment(type, plan ? { planId: plan.id } : { amount });
            const form = document.createElement("form");
            form.method = submit.method;
            form.action = submit.action;
            for (const [name, value] of Object.entries(submit.params)) {
                const input = document.createElement("input");
                input.type = "hidden";
                input.name = name;
                input.value = value;
                form.appendChild(input);
            }
            document.body.appendChild(form);
            form.submit();
            form.remove();
        } catch (error) {
            onError(error);
            setBusy(false);
        }
    };

    return <form onSubmit={submit}>
        <fieldset disabled={busy} className="min-w-0 space-y-4">
            <legend className="text-base font-semibold">账户充值</legend>
            {plans.length > 0 && <div className="grid grid-cols-2 gap-2">
                {plans.map((item) => <Button key={item.id} type="button" variant="outline" aria-pressed={planId === item.id}
                    onClick={() => { setPlanId(item.id); setAmount(""); }}
                    className="h-auto min-w-0 flex-col items-start gap-1 rounded-xl p-3 aria-pressed:ring-1 aria-pressed:ring-foreground aria-pressed:bg-muted">
                    <span className="w-full truncate text-left text-xs text-muted-foreground">{item.name}</span>
                    <span className="text-lg font-semibold break-all whitespace-normal">¥{item.amount}</span>
                    {Number(item.bonus) > 0 && <span className="text-xs text-emerald-700 dark:text-emerald-400">赠 ¥{item.bonus}</span>}
                </Button>)}
            </div>}
            <Input aria-label="自定义充值金额" inputMode="decimal" placeholder="自定义金额（元）" value={amount}
                onFocus={() => setPlanId("")} onChange={(event) => { setPlanId(""); setAmount(event.target.value); }} />
            {amount && !valid && <p className="text-xs text-destructive">请输入 0.01 至 999999.99 元，最多两位小数。</p>}
            <div className="flex flex-wrap gap-2">
                {payTypes.map((key) => <Button key={key} type="button" variant={type === key ? "secondary" : "outline"} aria-pressed={type === key}
                    className="aria-pressed:ring-1 aria-pressed:ring-foreground" onClick={() => setType(key)}>{methods[key]}</Button>)}
            </div>
            <Button className="w-full" disabled={!valid || !type || busy} type="submit">
                {busy ? "正在前往支付…" : valid ? `支付 ¥${plan?.amount ?? amount}` : "请选择套餐或输入金额"}
            </Button>
        </fieldset>
    </form>;
}
