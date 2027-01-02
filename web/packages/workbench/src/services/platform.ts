import { PLATFORM_CHANNEL_ID, PLATFORM_GROUP_ID, usePlatformCatalog } from "@workbench/stores/use-platform-catalog";
import type { ChannelModel, ModelChannel } from "@infinite-canvas/shared/channels";
import { createModelChannel, createModelGroup, setPlatformChannel } from "@workbench/stores/use-config-store";

/**
 * 视频工坊平台（apps/api）接入：
 * - 登录 / 注册 / 用户信息
 * - 平台模型目录（OpenAI 兼容 /v1/models）
 * - 平台渠道自动注入：用户无需手动配置密钥，调用统一走平台网关
 */

export const PLATFORM_API = (import.meta.env.VITE_PLATFORM_API || "http://127.0.0.1:8000").replace(/\/+$/, "");

const TOKEN_KEY = "spgf_user_token";

export function getPlatformToken() {
    return localStorage.getItem(TOKEN_KEY) || "";
}

export function setPlatformToken(token: string) {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
}

export class PlatformLoginRequired extends Error {}

async function api<T>(path: string, init?: RequestInit): Promise<T> {
    const token = getPlatformToken();
    const response = await fetch(`${PLATFORM_API}${path}`, {
        ...init,
        headers: { ...(init?.headers || {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    });
    const data = await response.json().catch(() => null);
    if (response.status === 401) throw new PlatformLoginRequired(data?.message || "请重新登录");
    const failed = !response.ok || (data && typeof data.code === "number" && data.code !== 0);
    if (failed) throw new Error(data?.message || `请求失败（${response.status}）`);
    return (data && data.data !== undefined && (init?.headers as any)?.Accept !== "raw" ? data.data : data) as T;
}

export type PlatformUser = {
    id: string;
    username?: string | null;
    phone?: string | null;
    email?: string | null;
    nickname?: string | null;
    avatarUrl?: string | null;
    memberTier?: { id: string; name: string; discount: number } | null;
};

export type PlatformModel = {
    id: string;
    name?: string;
    capability: string;
    description?: string | null;
    tags?: string[];
    params?: { resolutions?: string[]; durations?: number[]; ratios?: string[] } | null;
    priceType?: string;
    price?: number;
    listPrice?: number;
    outputPrice?: number;
    listOutputPrice?: number;
    referenceVideoPrice?: number | null;
    billReferenceVideo?: boolean;
    isHot?: boolean;
    hotBadge?: string | null;
    available?: boolean;
};

export type LoginResult = { token: string; user: PlatformUser };

export function platformLogin(account: string, password: string) {
    return api<LoginResult>("/v1/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ account, password }) });
}

export function platformRegister(payload: { account?: string; username?: string; phone?: string; email?: string; password: string; nickname?: string }) {
    return api<LoginResult>("/v1/auth/register", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
}

export function platformMe() {
    return api<PlatformUser>("/v1/auth/me");
}

export async function fetchPlatformModels() {
    // /v1/models 为 OpenAI 兼容形状 { object:"list", data:[...] }，api() 会自动取到 data 数组
    return api<PlatformModel[]>("/v1/models");
}

const CAPABILITIES = new Set(["video", "image", "audio", "text"]);

function buildPlatformChannel(models: PlatformModel[]): ModelChannel {
    const channelModels: ChannelModel[] = models
        .filter((m) => m.available !== false && CAPABILITIES.has(m.capability))
        .map((m) => ({ name: m.id, capability: m.capability as ChannelModel["capability"] }));
    return createModelChannel({
        id: PLATFORM_CHANNEL_ID,
        name: "视频工坊",
        baseUrl: PLATFORM_API,
        groups: [createModelGroup({ id: PLATFORM_GROUP_ID, name: "平台账号", apiKey: getPlatformToken(), models: channelModels })],
    });
}

let catalogRequest = 0;

export async function syncPlatformChannel() {
    const token = getPlatformToken();
    const request = ++catalogRequest;
    let models: PlatformModel[] = [];
    try {
        models = await fetchPlatformModels();
    } catch (error) {
        console.warn("[platform] sync failed", error);
    }
    if (request !== catalogRequest || token !== getPlatformToken()) return;
    usePlatformCatalog.setState({ models: new Map(models.map((model) => [model.id, model])) });
    setPlatformChannel(models.length ? buildPlatformChannel(models) : undefined);
}

export type WalletEntry = {
    id: string;
    kind: string;
    amount: string;
    balanceAfter: string;
    createdAt: string;
    task: { id: string; modelKey: string; charged: string | null; billingState: string } | null;
};
export type RechargePlan = { id: string; name: string; amount: string; bonus: string };
export type Wallet = { balance: string; plans: RechargePlan[]; total: number; rows: WalletEntry[] };
export type PaymentType = "alipay" | "wxpay";
export type PaymentOrder = { id: string; planName: string; amount: string; bonus: string; type: PaymentType; status: string; createdAt: string };
type PaymentSubmit = { action: string; method: "POST"; params: Record<string, string> };

export function loadWallet(current: number, signal: AbortSignal) {
    return api<Wallet>(`/v1/wallet?current=${current}`, { signal });
}

export function paymentConfig(signal: AbortSignal) {
    return api<{ enabled: boolean; payTypes: PaymentType[] }>("/v1/payments/config", { signal });
}

export function paymentOrders(current: number, signal: AbortSignal) {
    return api<{ total: number; rows: PaymentOrder[] }>(`/v1/payments/orders?current=${current}`, { signal });
}

export function paymentOrder(id: string, signal: AbortSignal) {
    return api<PaymentOrder>(`/v1/payments/orders/${encodeURIComponent(id)}`, { signal });
}

export function createPayment(type: PaymentType, choice: { planId: string } | { amount: string }) {
    return api<{ order: PaymentOrder; submit: PaymentSubmit }>("/v1/payments/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...choice, type }),
    });
}
