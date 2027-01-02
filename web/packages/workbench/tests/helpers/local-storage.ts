// Zustand 在模块初始化时读取 localStorage，使用进程内存隔离测试数据。
const entries = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
        get length() { return entries.size; },
        clear: () => entries.clear(),
        key: (index) => Array.from(entries.keys())[index] ?? null,
        getItem: (key) => entries.get(key) ?? null,
        setItem: (key, value) => { entries.set(key, String(value)); },
        removeItem: (key) => { entries.delete(key); },
    } satisfies Storage,
});
