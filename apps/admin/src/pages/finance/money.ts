const format = new Intl.NumberFormat('zh-CN', {
  minimumFractionDigits: 4,
  maximumFractionDigits: 12,
  useGrouping: false,
});

export const money = (value: string | null) =>
  value == null ? '—' : `¥${format.format(Number(value))}`;
