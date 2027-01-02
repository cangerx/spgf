import { request } from '@umijs/max';
import {
  App,
  Button,
  Input,
  InputNumber,
  Modal,
  Select,
  Space,
  Table,
  Tag,
} from 'antd';
import { useState } from 'react';
import { API_BASE } from '@/services/ant-design-pro/api';

const endpoint = `${API_BASE}/api/admin/models/upstream`;
type Channel = { id: string; name: string; type: string; status: number };
type Row = {
  modelKey: string;
  displayName: string;
  description: string;
  type: string;
  priceType: string;
  price?: number | null;
  outputPrice?: number | null;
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
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const reset = (id?: string) => {
    choose(id);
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
  const submit = async (importing: boolean) => {
    const items = rows
      .filter((r) => selected.includes(r.modelKey))
      .map(({ modelKey, type, priceType, price, outputPrice }) => ({
        modelKey,
        type,
        priceType,
        price,
        ...(type === 'llm' && { outputPrice }),
      }));
    if (
      importing &&
      items.some(
        (i) => i.price == null || (i.type === 'llm' && i.outputPrice == null),
      )
    ) {
      message.warning('请填写所有已选模型的售价');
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
        width="min(1120px, 96vw)"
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
        <Space wrap>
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
            placeholder="搜索模型名称或 ID"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
        </Space>
        <p>
          上游基础价仅供参考，未计入分组倍率。请核对模型类型和计费方式，填写人民币售价。每次最多导入
          100 个，新模型默认下架。
        </p>
        {notice && (
          <p role="status">
            {notice}
            。带日期的价格和介绍来自历史快照，其他缺失资料可在导入后补充。
          </p>
        )}
        <Table<Row>
          loading={busy}
          rowKey="modelKey"
          size="small"
          scroll={{ x: 960, y: 430 }}
          dataSource={rows.filter((r) =>
            `${r.modelKey} ${r.displayName}`
              .toLowerCase()
              .includes(filter.trim().toLowerCase()),
          )}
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
              width: 360,
              render: (_, r) => (
                <div style={{ overflowWrap: 'anywhere' }}>
                  <strong>{r.displayName}</strong>{' '}
                  {r.exists && <Tag>已存在</Tag>}
                  {r.displayName !== r.modelKey && <div>{r.modelKey}</div>}
                  <div style={{ fontSize: 12 }}>
                    {r.description || '暂无介绍'}
                  </div>
                </div>
              ),
            },
            {
              title: '上游基础价',
              width: 185,
              render: (_, r) => (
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
                      price: null,
                    })
                  }
                />
              ),
            },
            {
              title: '计费方式',
              width: 115,
              render: (_, r) => (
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
              title: '平台售价（元）',
              width: 160,
              render: (_, r) =>
                r.exists ? (
                  '保留原售价'
                ) : r.type === 'llm' ? (
                  <div>
                    <small>元 / 百万 Token</small>
                    {(['price', 'outputPrice'] as const).map((field) => (
                      <InputNumber
                        key={field}
                        aria-label={`${r.modelKey} ${field === 'price' ? '输入' : '输出'}售价`}
                        prefix={field === 'price' ? '输入' : '输出'}
                        style={{ width: '100%', marginTop: 4 }}
                        min={0}
                        max={999999.9999}
                        precision={4}
                        disabled={busy}
                        value={r[field]}
                        onChange={(value) =>
                          patch(r.modelKey, { [field]: value })
                        }
                      />
                    ))}
                  </div>
                ) : (
                  <InputNumber
                    aria-label={`${r.modelKey} 售价`}
                    style={{ width: '100%' }}
                    min={0}
                    max={999999.9999}
                    precision={4}
                    disabled={busy}
                    value={r.price}
                    placeholder="输入售价"
                    onChange={(price) => patch(r.modelKey, { price })}
                  />
                ),
            },
          ]}
        />
      </Modal>
    </>
  );
}
