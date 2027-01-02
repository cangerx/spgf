import { create } from "zustand";
import type { PlatformModel } from "@workbench/services/platform";
import type { ModelChannel } from "@infinite-canvas/shared/channels";

export const PLATFORM_CHANNEL_ID = "spgf-platform";
export const PLATFORM_GROUP_ID = "spgf-platform-user";

// 会员单价和可见范围只用于当前账号，不复用上一次登录的目录。
export const usePlatformCatalog = create<{ models: ReadonlyMap<string, PlatformModel> }>(() => ({ models: new Map() }));

export function personalChannels(channels: ModelChannel[]) {
    return channels.filter((channel) => channel.id !== PLATFORM_CHANNEL_ID);
}
