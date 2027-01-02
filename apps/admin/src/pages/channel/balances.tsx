import { request } from '@umijs/max';
import {
  App,
  Button,
  Card,
  Form,
  InputNumber,
  Modal,
  Select,
  Space,
  Table,
  Tag,
} from 'antd';
import { useEffect, useState } from 'react';
import { API_BASE } from '@/services/ant-design-pro/api';

const base = `${API_BASE}/api/admin/channels`;
type Policy = { minutes: number; threshold: number | null };
type Balance = {
  minutes: number;
  id: string;
  name: string;
  type: 'newapi' | 'openai_compatible';
  consoleUrl: string | null;
  status: number;
  checkedAt: string | null;
  successAt: string | null;
  low: string[];
  expired: boolean;
  error: string | null;
  compute: {
    available: number | null;
    total: number | null;
    frozen: number | null;
    threshold: number | null;
  } | null;
  usd: {
    token: number | null;
    used: number;
    account: number | null;
    accountUsed: number | null;
    threshold: number | null;
    defaultRate: boolean;
  };
  snapshot: {
    unlimited: boolean;
    expiresAt: string | null;
  } | null;
};

const time = (value: string | null) =>
  value ? new Date(value).toLocaleString('zh-CN', { hour12: false }) : '—';
const usd = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 2,
  maximumFractionDigits: 6,
});
const money = (value: number | null) =>
  value == null ? '—' : usd.format(value);
const compute = (value: number | null) =>
  value == null
    ? '—'
    : `${value.toLocaleString('zh-CN', { maximumFractionDigits: 6 })} 算力`;
const interval = (minutes: number) => (minutes ? `每 ${minutes} 分钟` : '关闭');

function Status({ row }: { row: Balance }) {
  if (!row.status) return <Tag>已停用</Tag>;
  if (!row.checkedAt) return <Tag>未查询</Tag>;
  const unknown = row.snapshot?.unlimited && row.usd.account == null;
  return (
    <Space orientation="vertical" size={2}>
      {row.error && <Tag color="error">{row.error}</Tag>}
      {row.error && row.successAt && <span>显示上次成功数据</span>}
      {row.expired && <Tag color="error">令牌已过期</Tag>}
      {row.low.length > 0 && (
        <Tag color="warning">{row.low.join('、')}余额低</Tag>
      )}
      {unknown && <Tag>账户余额未知</Tag>}
      {!row.error && !row.expired && !unknown && !row.low.length && (
        <Tag color="success">已查询</Tag>
      )}
    </Space>
  );
}

export default function ChannelBalances() {
  const { message } = App.useApp();
  const [rows, setRows] = useState<Balance[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [revision, setRevision] = useState(0);
  const [pending, setPending] = useState('');
  const [editing, setEditing] = useState<Balance>();
  const [form] = Form.useForm<Policy>();
  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const { data } = await request<{ data: Balance[] }>(`${base}/balances`);
        if (active) {
          setRows(data);
          setFailed(false);
        }
      } catch {
        if (active) setFailed(true);
      } finally {
        if (active) setLoading(false);
      }
    };
    if (pending) return;
    void load();
    const timer = window.setInterval(load, 60000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [revision, pending]);

  const update = async (
    id: string,
    policy?: {
      minutes: number;
      thresholdUsd?: number | null;
      thresholdCompute?: number | null;
    },
  ) => {
    setPending(id);
    try {
      const { data } = await request<{ data: Balance }>(
        `${base}/${id}/balance`,
        {
          method: policy ? 'PUT' : 'POST',
          data: policy,
        },
      );
      setRows((old) => old.map((r) => (r.id === id ? data : r)));
      if (policy) {
        setEditing(undefined);
        message.success('已保存监控设置');
      } else if (data.error) message.error(data.error);
      else message.success('余额已更新');
    } catch {
      message.error('操作失败，请刷新列表后重试');
    } finally {
      setPending('');
    }
  };

  return (
    <Card
      title="上游余额监控"
      extra={
        <Button disabled={!!pending} onClick={() => setRevision((v) => v + 1)}>
          刷新列表
        </Button>
      }
    >
      <p>
        通联显示可用算力，展开可查看总算力和冻结算力。其他渠道以美元（USD）显示。OpenAI
        兼容渠道需另行支持余额接口。未提供余额时请前往上游控制台查看。列表每分钟读取一次已保存的结果。
      </p>
      {failed && <p role="alert">读取失败，列表数据可能已过期，请刷新重试。</p>}
      <Table<Balance>
        loading={loading}
        dataSource={rows}
        rowKey="id"
        size="middle"
        scroll={{ x: 'max-content' }}
        locale={{ emptyText: '暂无可监控渠道' }}
        expandable={{
          expandedRowRender: (r) => (
            <Space wrap size="large">
              {r.usd.defaultRate && <span>按 New API 默认比例估算</span>}
              <span>最近查询 {time(r.checkedAt)}</span>
              {r.compute ? (
                <>
                  <span>总算力 {compute(r.compute.total)}</span>
                  <span>冻结 {compute(r.compute.frozen)}</span>
                </>
              ) : (
                <>
                  <span>令牌已用 {money(r.usd.used)}</span>
                  <span>账户已用 {money(r.usd.accountUsed)}</span>
                  <span>令牌到期 {time(r.snapshot?.expiresAt ?? null)}</span>
                </>
              )}
            </Space>
          ),
        }}
        columns={[
          { title: '渠道', dataIndex: 'name' },
          {
            title: '协议',
            render: (_, r) =>
              r.compute
                ? '通联'
                : r.type === 'newapi'
                  ? 'New API'
                  : 'OpenAI 兼容',
          },
          { title: '状态', render: (_, r) => <Status row={r} /> },
          {
            title: '账户余额',
            render: (_, r) =>
              r.compute
                ? compute(r.compute.available)
                : r.usd.account == null && r.snapshot
                  ? '未提供'
                  : money(r.usd.account),
          },
          {
            title: '令牌剩余',
            render: (_, r) =>
              r.snapshot?.unlimited ? '不限额' : money(r.usd.token),
          },
          {
            title: '提醒阈值',
            render: (_, r) =>
              r.compute ? compute(r.compute.threshold) : money(r.usd.threshold),
          },
          { title: '自动查询', render: (_, r) => interval(r.minutes) },
          { title: '最近成功时间', render: (_, r) => time(r.successAt) },
          {
            title: '操作',
            render: (_, r) => (
              <Space>
                <Button
                  type="link"
                  size="small"
                  loading={pending === r.id && !editing}
                  disabled={!r.status || !!pending}
                  onClick={() => update(r.id)}
                >
                  查询余额
                </Button>
                {r.consoleUrl && r.type === 'openai_compatible' && (
                  <a
                    target="_blank"
                    rel="noopener noreferrer"
                    href={r.consoleUrl}
                  >
                    上游控制台
                  </a>
                )}
                <Button
                  type="link"
                  size="small"
                  disabled={!!pending}
                  onClick={() => {
                    setEditing(r);
                    form.setFieldsValue({
                      minutes: r.minutes,
                      threshold: r.compute
                        ? r.compute.threshold
                        : r.usd.threshold,
                    });
                  }}
                >
                  监控设置
                </Button>
              </Space>
            ),
          },
        ]}
      />
      <Modal
        title={`${editing?.name ?? ''} · 监控设置`}
        open={!!editing}
        onCancel={() => setEditing(undefined)}
        confirmLoading={!!pending}
        okText="保存设置"
        onOk={() => form.submit()}
      >
        <Form<Policy>
          form={form}
          layout="vertical"
          onFinish={(values) => {
            if (editing)
              void update(editing.id, {
                minutes: values.minutes,
                ...(editing.compute
                  ? { thresholdCompute: values.threshold ?? null }
                  : { thresholdUsd: values.threshold ?? null }),
              });
          }}
        >
          <Form.Item
            name="minutes"
            label="自动查询间隔"
            extra="自动查询只针对启用的渠道。"
          >
            <Select
              options={[0, 5, 15, 30, 60].map((value) => ({
                value,
                label: interval(value),
              }))}
            />
          </Form.Item>
          <Form.Item
            name="threshold"
            label={
              editing?.compute ? '可用算力提醒阈值' : '低余额提醒阈值（美元）'
            }
            extra="可用余额小于等于阈值时显示提醒。留空关闭提醒，填 0 仅提醒额度耗尽。"
            rules={[
              {
                type: 'number',
                min: 0,
                max: 9999999999,
                message: '请输入有效的非负数',
              },
            ]}
          >
            <InputNumber
              min={0}
              precision={6}
              prefix={editing?.compute ? undefined : '$'}
              style={{ width: '100%' }}
              placeholder={editing?.compute ? '请输入算力' : '请输入美元金额'}
            />
          </Form.Item>
        </Form>
      </Modal>
    </Card>
  );
}
