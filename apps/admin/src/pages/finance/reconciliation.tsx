import { PageContainer } from '@ant-design/pro-components';
import { request } from '@umijs/max';
import { App, Button, Card, DatePicker, Space, Switch, Table, Tag } from 'antd';
import dayjs from 'dayjs';
import { useEffect, useState } from 'react';
import { API_BASE } from '@/services/ant-design-pro/api';

const url = `${API_BASE}/api/admin/finance/reconciliations`;
type Channel = {
  id: string;
  name: string | null;
  tasks: number;
  settled: number;
  held: number;
  review: number;
  missing: number;
  revenue: string;
  cost: string | null;
  issues: number;
  issueIds: string[];
};
type Snapshot = {
  day: string;
  checkedAt: string;
  automatic: boolean;
  channels: Channel[];
};
type Result = { enabled: boolean; yesterday: string; rows: Snapshot[] };
const sum = (r: Snapshot, key: 'tasks' | 'issues' | 'review' | 'missing') =>
  r.channels.reduce((n, c) => n + c[key], 0);
const money = (value: string | null) =>
  value == null ? '—' : `¥${Number(value).toFixed(4)}`;

function Details({ channels }: { channels: Channel[] }) {
  return (
    <Table<Channel>
      dataSource={channels}
      size="small"
      rowKey="id"
      pagination={false}
      scroll={{ x: 'max-content' }}
      columns={[
        { title: '渠道', render: (_, r) => `${r.name ?? '未知渠道'} #${r.id}` },
        { title: '任务', dataIndex: 'tasks' },
        { title: '结算', dataIndex: 'settled' },
        { title: '预占中', dataIndex: 'held' },
        { title: '待核对', dataIndex: 'review' },
        { title: '消费收入', dataIndex: 'revenue', render: money },
        { title: '已知成本', dataIndex: 'cost', render: money },
        { title: '成本未知', dataIndex: 'missing' },
        { title: '差异笔数', dataIndex: 'issues' },
        {
          title: '异常任务号（最多 50 笔）',
          render: (_, r) =>
            r.issueIds.length
              ? r.issueIds.map((id) => <div key={id}>{id}</div>)
              : '—',
        },
      ]}
    />
  );
}

export default function ReconciliationPage() {
  return (
    <PageContainer>
      <Reconciliation />
    </PageContainer>
  );
}

function Reconciliation() {
  const { message } = App.useApp();
  const [data, setData] = useState<Result>();
  const [day, setDay] = useState('');
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let active = true;
    setBusy(true);
    request<{ data: Result }>(url)
      .then(({ data: latest }) => {
        if (!active) return;
        setData(latest);
        setDay((old) => old || latest.yesterday);
      })
      .catch(() => {
        if (active) message.error('读取每日核对记录失败');
      })
      .finally(() => {
        if (active) setBusy(false);
      });
    return () => {
      active = false;
    };
  }, [message, revision]);

  const save = async (enabled: boolean) => {
    if (!data) return;
    setBusy(true);
    try {
      await request(url, { method: 'PUT', data: { enabled } });
      setData({ ...data, enabled });
      message.success(enabled ? '已开启每日核对' : '已关闭每日核对');
    } catch {
      message.error('保存失败');
    } finally {
      setBusy(false);
    }
  };
  const run = async () => {
    if (!data) return;
    setBusy(true);
    try {
      const { data: row } = await request<{ data: Snapshot }>(url, {
        method: 'POST',
        data: { day },
      });
      setData({
        ...data,
        rows: [row, ...data.rows.filter((r) => r.day !== day)],
      });
      message.success('已完成核对');
    } catch {
      message.error('核对失败，请检查日期后重试');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card>
      <Space wrap>
        每日自动核对
        <Switch
          aria-label="每日自动核对"
          checked={data?.enabled ?? false}
          disabled={!data || busy}
          onChange={save}
        />
        <DatePicker
          allowClear={false}
          value={day ? dayjs(day) : null}
          disabled={busy || !data}
          disabledDate={(d) => d.format('YYYY-MM-DD') > (data?.yesterday ?? '')}
          onChange={(d) => {
            if (d) setDay(d.format('YYYY-MM-DD'));
          }}
        />
        <Button type="primary" onClick={run} disabled={!day || busy}>
          立即核对
        </Button>
        <Button disabled={busy} onClick={() => setRevision((v) => v + 1)}>
          刷新
        </Button>
      </Space>
      <p>
        按北京时间核对前一日的平台生成任务与钱包流水。手动核对会更新所选日期的记录，不会修改余额。展开查看各渠道和异常任务号。
      </p>
      <Table<Snapshot>
        rowKey="day"
        dataSource={data?.rows}
        loading={busy}
        size="middle"
        scroll={{ x: 'max-content' }}
        expandable={{
          expandedRowRender: (r) => <Details channels={r.channels} />,
          rowExpandable: (r) => r.channels.length > 0,
        }}
        columns={[
          { title: '核对日期', dataIndex: 'day' },
          {
            title: '执行时间',
            render: (_, r) =>
              new Date(r.checkedAt).toLocaleString('zh-CN', { hour12: false }),
          },
          { title: '方式', render: (_, r) => (r.automatic ? '自动' : '手动') },
          { title: '渠道数', render: (_, r) => r.channels.length },
          { title: '任务数', render: (_, r) => sum(r, 'tasks') },
          { title: '待核对', render: (_, r) => sum(r, 'review') },
          { title: '成本未知', render: (_, r) => sum(r, 'missing') },
          {
            title: '账务差异',
            render: (_, r) =>
              !r.channels.length ? (
                '无任务'
              ) : sum(r, 'issues') ? (
                <Tag color="error">{sum(r, 'issues')} 笔差异</Tag>
              ) : (
                <Tag color="success">无差异</Tag>
              ),
          },
        ]}
      />
    </Card>
  );
}
