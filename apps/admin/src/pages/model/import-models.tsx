import { request } from '@umijs/max';
import {
  App,
  Button,
  Input,
  InputNumber,
  Modal,
  Select,
  Alert,
  Table,
  Tag,
} from 'antd';
import { useState } from 'react';
import { API_BASE } from '@/services/ant-design-pro/api';

import ImportPricing, { type TokenPrices } from './import-pricing';
import styles from './import-models.css';

const endpoint = `${API_BASE}/api/admin/models/upstream`;
type Channel = { id: string; name: string; type: string; status: number };
type Row = TokenPrices & {
  displayName: string;
  description: string;
  type: string;
  priceType: string;
  exists: boolean;
  basePrice: string | null;
  snapshotDate: string | null;
};
const types = [
  { value: 'video', label: '视频' },
  { value: 'image', label: '图片' },
  { value: 'llm', label: '文本' },
  { value: 'audio', label: '音频' },
];
const units = (type: string) =>
  type === 'llm'
    ? [{ value: 'per_token', label: '按 Token' }]
    : [
        { value: 'per_run', label: '按次' },
        ...(type === 'video' ? [{ value: 'per_second', label: '按秒' }] : []),
        ...(type === 'image' ? [{ value: 'per_image', label: '按张' }] : []),
      ];

export default function ImportModels({
  channels,
  onImported,
}: {
  channels: Channel[];
  onImported: () => void;
}) {
  const options = channels
    .filter((c) => c.type === 'newapi' && c.status === 1)
    .map((c) => ({ value: c.id, label: c.name }));
  const { message } = App.useApp();
  const [open, setOpen] = useState(false);
  const [channelId, choose] = useState<string>();
  const [rows, setRows] = useState<Row[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [filter, setFilter] = useState('');
  const [scope, setScope] = useState('all');
  const chosen = rows.filter((r) => selected.includes(r.modelKey));
  const texts = chosen.filter((r) => r.type === 'llm');
  const incomplete = (r: Row) =>
    r.price == null ||
    (r.type === 'llm' &&
      (r.outputPrice == null ||
        (r.unitCost == null) !== (r.outputCost == null)));
  const missing = chosen.filter(incomplete);
  const visible = rows.filter(
    (r) =>
      (scope === 'all' ||
        scope === r.type ||
        (scope === 'selected' && selected.includes(r.modelKey))) &&
      `${r.modelKey} ${r.displayName}`
        .toLowerCase()
        .includes(filter.trim().toLowerCase()),
  );
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const reset = (id?: string) => {
    choose(id);
    setScope('all');
    setRows([]);
    setSelected([]);
    setNotice('');
    setFilter('');
  };
  const patch = (key: string, values: Partial<Row>) =>
    setRows((previous) =>
      previous.map((row) =>
        row.modelKey === key ? { ...row, ...values } : row,
      ),
    );
  function fields(row: Row, cost: boolean) {
    const token = row.type === 'llm';
    if (row.exists) return cost ? '—' : '保留原售价';
    if (cost && !token) return '—';
    const keys = cost
      ? (['unitCost', 'outputCost'] as const)
      : (['price', 'outputPrice'] as const);
    const paired = cost && (row.unitCost != null || row.outputCost != null);
    return (
      <div className={styles.pricePair}>
        {keys.slice(0, token ? 2 : 1).map((key, i) => {
          const label =
            (token ? (i ? '输出' : '输入') : '') + (cost ? '成本' : '售价');
          return (
            <InputNumber
              key={key}
              aria-label={`${row.modelKey} ${label}`}
              prefix="¥"
              controls={false}
              style={{ width: '100%', minHeight: 30 }}
              min={0}
              max={999999.9999}
              precision={4}
              disabled={busy}
              value={row[key]}
              status={
                selected.includes(row.modelKey) &&
                row[key] == null &&
                (!cost || paired)
                  ? 'warning'
                  : undefined
              }
              placeholder={cost ? '选填' : label}
              onChange={(value) => patch(row.modelKey, { [key]: value })}
            />
          );
        })}
      </div>
    );
  }
  const submit = async (importing: boolean) => {
    const items = chosen.map(
      ({
        modelKey,
        type,
        priceType,
        price,
        outputPrice,
        unitCost,
        outputCost,
      }) => ({
        modelKey,
        type,
        priceType,
        price,
        ...(type === 'llm' && { outputPrice, unitCost, outputCost }),
      }),
    );
    if (importing && missing.length) {
      message.warning(
        `请补全 ${missing[0].modelKey} 的售价，文本成本需成对填写或都留空`,
      );
      setScope('selected');
      setFilter(missing[0].modelKey);
      return;
    }
    setBusy(true);
    try {
      if (importing) {
        const { data } = await request<{ data: { count: number } }>(endpoint, {
          method: 'POST',
          data: { channelId, items },
          skipErrorHandler: true,
        });
        message.success(`已导入 ${data.count} 个模型并绑定渠道，请确认后上架`);
        setOpen(false);
        onImported();
      } else {
        const { data } = await request<{
          data: { rows: Row[]; warning: string | null };
        }>(endpoint, {
          method: 'POST',
          data: { channelId },
          skipErrorHandler: true,
        });
        setScope('all');
        setRows(data.rows);
        setSelected([]);
        setFilter('');
        setNotice(data.warning ?? '');
      }
    } catch (error: any) {
      message.error(
        error?.response?.data?.message || '操作失败，请检查渠道后重试',
      );
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Button
        onClick={() => {
          reset(options[0]?.value);
          setOpen(true);
        }}
      >
        从渠道拉取
      </Button>
      <Modal
        open={open}
        title="从 New API 导入模型"
        width="min(1180px, 96vw)"
        centered
        destroyOnHidden
        cancelText="取消"
        styles={{
          body: { maxHeight: 'calc(100dvh - 155px)', overflowY: 'auto' },
        }}
        onCancel={() => setOpen(false)}
        closable={!busy}
        keyboard={!busy}
        mask={{ closable: !busy }}
        okText={`导入所选（${selected.length}）`}
        onOk={() => submit(true)}
        okButtonProps={{
          disabled: busy || !selected.length || selected.length > 100,
        }}
        cancelButtonProps={{ disabled: busy }}
      >
        <div className={styles.toolbar}>
          <Select
            aria-label="上游渠道"
            style={{ width: 230 }}
            value={channelId}
            disabled={busy}
            placeholder="请选择启用的 New API 渠道"
            options={options}
            onChange={reset}
          />
          <Button
            type="primary"
            disabled={!channelId || busy}
            onClick={() => submit(false)}
          >
            拉取模型
          </Button>
          <Input
            allowClear
            style={{ width: 210 }}
            placeholder="搜索模型名称或 ID"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
          <Select
            aria-label="筛选范围"
            style={{ width: 150 }}
            value={scope}
            onChange={setScope}
            options={[
              { value: 'all', label: `全部模型（${rows.length}）` },
              { value: 'selected', label: `已选（${chosen.length}）` },
              ...types,
            ]}
          />
        </div>
        {notice && (
          <Alert
            showIcon
            type="warning"
            title={`${notice}。带日期的报价为历史快照，未提供实时报价的模型请手动定价。`}
          />
        )}
        {rows.some((r) => r.type === 'llm' && !r.exists) && (
          <ImportPricing
            key={channelId}
            selected={texts}
            busy={busy}
            apply={(changes) =>
              setRows((previous) =>
                previous.map((row) =>
                  changes.has(row.modelKey)
                    ? { ...row, ...changes.get(row.modelKey) }
                    : row,
                ),
              )
            }
          />
        )}
        <div className={styles.summary}>
          <span>
            文本按百万 Token
            计价，输入和输出分别填写。成本可同时留空。新模型默认下架。
          </span>
          <span>
            已选 {chosen.length} / 100　
            {missing.length > 0 && (
              <Tag color="orange">待补全 {missing.length}</Tag>
            )}
          </span>
        </div>
        <Table<Row>
          loading={busy}
          rowKey="modelKey"
          size="small"
          scroll={{ x: 990, y: 'clamp(210px, 100dvh - 474px, 430px)' }}
          dataSource={visible}
          locale={{
            emptyText: rows.length
              ? '没有匹配的模型'
              : '选择上游渠道后点击「拉取模型」',
          }}
          pagination={{ defaultPageSize: 10, showSizeChanger: true }}
          rowSelection={{
            selectedRowKeys: selected,
            preserveSelectedRowKeys: true,
            onChange: (keys) => setSelected(keys.map(String)),
            getCheckboxProps: (r) => ({ disabled: r.exists || busy }),
          }}
          columns={[
            {
              title: '上游模型及介绍',
              width: 288,
              render: (_, r) => (
                <div className={styles.model}>
                  <strong>{r.displayName}</strong>{' '}
                  {r.exists && <Tag>已存在</Tag>}
                  {r.displayName !== r.modelKey && <div>{r.modelKey}</div>}
                  <div className={styles.description} title={r.description}>
                    {r.description || '暂无介绍'}
                  </div>
                </div>
              ),
            },
            {
              title: '类型',
              width: 110,
              render: (_, r) => (
                <Select
                  aria-label={`${r.modelKey} 类型`}
                  value={r.type}
                  disabled={r.exists || busy}
                  options={types}
                  onChange={(type) =>
                    patch(r.modelKey, {
                      type,
                      priceType: type === 'llm' ? 'per_token' : 'per_run',
                      outputPrice: null,
                      unitCost: null,
                      outputCost: null,
                      price: null,
                    })
                  }
                />
              ),
            },
            {
              title: '计费方式',
              width: 120,
              render: (_, r) =>
                r.type === 'llm' ? (
                  <Tag color="blue">按 Token</Tag>
                ) : (
                  <Select
                    aria-label={`${r.modelKey} 计费方式`}
                    value={r.priceType}
                    disabled={r.exists || busy}
                    options={units(r.type)}
                    onChange={(priceType) =>
                      patch(r.modelKey, { priceType, price: null })
                    }
                  />
                ),
            },
            {
              title: '上游基础价（美元）',
              width: 176,
              render: (_, r) =>
                r.type === 'llm' ? (
                  <div className={styles.pricePair}>
                    {r.tokenUsd ? (
                      <>
                        <div>
                          <small>输入</small>${r.tokenUsd.input}
                        </div>
                        <div>
                          <small>输出</small>
                          {r.tokenUsd.output == null
                            ? '未提供'
                            : `$${r.tokenUsd.output}`}
                        </div>
                      </>
                    ) : (
                      <>
                        {r.basePrice && <small>{r.basePrice}</small>}
                        {r.snapshotDate && <Tag>{r.snapshotDate} 快照</Tag>}
                        <div>
                          <small>输入</small>—
                        </div>
                        <div>
                          <small>输出</small>—
                        </div>
                      </>
                    )}
                  </div>
                ) : (
                  <div>
                    {r.basePrice || '未提供'}
                    {r.snapshotDate && (
                      <div>
                        <Tag>{r.snapshotDate} 快照</Tag>
                      </div>
                    )}
                  </div>
                ),
            },
            {
              title: '渠道成本（元）',
              width: 152,
              render: (_, row) => fields(row, true),
            },
            {
              title: '平台售价（元）',
              width: 152,
              render: (_, row) => fields(row, false),
            },
          ]}
        />
      </Modal>
    </>
  );
}
