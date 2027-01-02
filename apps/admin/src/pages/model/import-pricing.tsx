import { App, Button, InputNumber, Select } from 'antd';
import { useState } from 'react';
import styles from './import-models.css';

export type TokenPrices = {
  modelKey: string;
  tokenUsd: { input: number; output: number | null } | null;
  price?: number | null;
  outputPrice?: number | null;
  unitCost?: number | null;
  outputCost?: number | null;
};

const max = 999999.9999;
const decimal = new Intl.NumberFormat('en-US', {
  useGrouping: false,
  maximumFractionDigits: 4,
});
function rate(value: number) {
  const rounded = Number(decimal.format(Number(value.toPrecision(14))));
  if (!Number.isFinite(rounded) || rounded > max || (value > 0 && !rounded))
    return null;
  return rounded;
}

type Values = Pick<
  TokenPrices,
  'unitCost' | 'outputCost' | 'price' | 'outputPrice'
>;

export default function ImportPricing({
  selected,
  busy,
  apply,
}: {
  selected: TokenPrices[];
  busy: boolean;
  apply: (changes: Map<string, Values>) => void;
}) {
  const { message, modal } = App.useApp();
  const [mode, setMode] = useState('convert');
  const [exchange, setExchange] = useState<number | null>(null);
  const [group, setGroup] = useState<number | null>(1);
  const [multiplier, setMultiplier] = useState<number | null>(1);
  const [input, setInput] = useState<number | null>(null);
  const [output, setOutput] = useState<number | null>(null);
  const convert = mode === 'convert';
  function batch() {
    const changes = new Map<string, Values>();
    for (const row of selected) {
      if (!convert) {
        changes.set(row.modelKey, { price: input, outputPrice: output });
        continue;
      }
      const usd = row.tokenUsd;
      if (!usd || usd.output == null || !exchange || !group || !multiplier)
        continue;
      const cost = usd.input * exchange * group;
      const out = usd.output * exchange * group;
      const values = {
        unitCost: rate(cost),
        outputCost: rate(out),
        price: rate(cost * multiplier),
        outputPrice: rate(out * multiplier),
      };
      if (Object.values(values).every((v) => v != null))
        changes.set(row.modelKey, values);
    }
    if (!changes.size) {
      message.warning('没有可换算的完整报价，请手填或使用统一售价');
      return;
    }
    const commit = () => {
      apply(changes);
      const skipped = selected.length - changes.size;
      message.success(
        `已填入 ${changes.size} 个文本模型${skipped ? `，跳过 ${skipped} 个报价不全或超出精度范围的模型` : ''}`,
      );
    };
    const overwrite = selected.some(
      (r) =>
        changes.has(r.modelKey) &&
        (r.price != null ||
          r.outputPrice != null ||
          (convert && (r.unitCost != null || r.outputCost != null))),
    );
    if (overwrite) {
      modal.confirm({
        title: `覆盖 ${changes.size} 个文本模型的${convert ? '成本和售价' : '售价'}？`,
        content:
          '包含其他分页或当前筛选条件下隐藏的已选模型。仅修改本次导入预览。',
        okText: '确认覆盖',
        cancelText: '取消',
        onOk: commit,
      });
    } else commit();
  }
  return (
    <section className={styles.batch}>
      <div className={styles.controls}>
        <strong>文本定价</strong>
        <Select
          aria-label="批量定价方式"
          value={mode}
          disabled={busy}
          onChange={setMode}
          options={[
            { value: 'convert', label: '按上游换算' },
            { value: 'fixed', label: '统一售价' },
          ]}
        />
        {convert ? (
          <>
            <InputNumber
              aria-label="美元汇率"
              prefix="美元汇率"
              placeholder="元 / 美元"
              controls={false}
              min={0.0001}
              precision={4}
              value={exchange}
              onChange={setExchange}
            />
            <InputNumber
              aria-label="分组倍率"
              prefix="分组倍率"
              controls={false}
              min={0.0001}
              precision={4}
              value={group}
              onChange={setGroup}
            />
            <InputNumber
              aria-label="售价倍率"
              prefix="售价倍率"
              controls={false}
              min={0.0001}
              precision={4}
              value={multiplier}
              onChange={setMultiplier}
            />
          </>
        ) : (
          <>
            <InputNumber
              aria-label="统一输入价"
              prefix="输入 ¥"
              controls={false}
              min={0}
              max={max}
              precision={4}
              value={input}
              onChange={setInput}
            />
            <InputNumber
              aria-label="统一输出价"
              prefix="输出 ¥"
              controls={false}
              min={0}
              max={max}
              precision={4}
              value={output}
              onChange={setOutput}
            />
          </>
        )}
        <Button
          onClick={batch}
          disabled={
            busy ||
            !selected.length ||
            (convert
              ? !exchange || !group || !multiplier
              : input == null || output == null)
          }
        >
          应用到所选文本（{selected.length}）
        </Button>
      </div>
      <div className={styles.hint}>
        {convert
          ? '每百万 Token 成本 = 上游美元价 × 汇率 × 分组倍率，售价 = 成本 × 售价倍率。仅换算输入、输出报价齐全的模型。'
          : '按元 / 百万 Token 批量设置输入、输出售价，保留已填的渠道成本。'}
      </div>
    </section>
  );
}
