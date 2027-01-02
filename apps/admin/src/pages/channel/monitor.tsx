import { request } from '@umijs/max';
import { App, Button, Card, Select, Space, Table, Tag } from 'antd';
import { useEffect, useState } from 'react';
import { API_BASE } from '@/services/ant-design-pro/api';
import { testChannel } from '@/services/spgf';

const base = `${API_BASE}/api/admin/channels`;
type Channel = {
  id: string;
  name: string;
  status: number;
  lastTestAt: string | null;
  lastTestOk: boolean | null;
  lastTestMsg: string | null;
  checks: number;
  failures: number;
  latency: number | null;
  tasks: number;
  switches: number;
  released: number;
  review: number;
};
type Check = {
  checkedAt: string;
  automatic: boolean;
  ok: boolean;
  latencyMs: number;
  message: string;
};
const time = (value: string) =>
  new Date(value).toLocaleString('zh-CN', { hour12: false });

function History({ id }: { id: string }) {
  const [rows, setRows] = useState<Check[]>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    request<{ data: Check[] }>(`${base}/${id}/checks`)
      .then(({ data }) => setRows(data))
      .catch(() => setFailed(true));
  }, [id]);
  if (failed) return <p>无法读取检测历史，请刷新重试。</p>;
  return (
    <Table<Check>
      rowKey="checkedAt"
      size="small"
      dataSource={rows}
      loading={!rows}
      pagination={false}
      columns={[
        { title: '最近 20 次检测', dataIndex: 'checkedAt', render: time },
        { title: '方式', render: (_, r) => (r.automatic ? '自动' : '手动') },
        { title: '耗时', render: (_, r) => `${r.latencyMs} ms` },
        {
          title: '检测结果',
          render: (_, r) => (
            <Tag color={r.ok ? 'success' : 'error'}>{r.message}</Tag>
          ),
        },
      ]}
    />
  );
}

export default function ChannelMonitor() {
  const { message } = App.useApp();
  const [days, setDays] = useState(1);
  const [minutes, setMinutes] = useState<number>();
  const [rows, setRows] = useState<Channel[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState('');
  const [revision, setRevision] = useState(0);
  const refresh = () => setRevision((v) => v + 1);
  useEffect(() => {
    let active = true;
    setLoading(true);
    request<{ data: { minutes: number; rows: Channel[] } }>(`${base}/monitor`, {
      params: { days },
    })
      .then(({ data }) => {
        if (!active) return;
        setMinutes(data.minutes);
        setRows(data.rows);
      })
      .catch(() => {
        if (active) {
          setRows([]);
          message.error('无法加载监控记录');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [days, revision, message]);

  const save = async (value: number) => {
    setSaving(true);
    try {
      await request(`${base}/monitor`, {
        method: 'PUT',
        data: { minutes: value },
      });
      setMinutes(value);
      message.success(value ? '已开启定时检测' : '已关闭定时检测');
    } catch {
      message.error('保存失败');
    } finally {
      setSaving(false);
    }
  };
  const test = async (id: string) => {
    setTesting(id);
    try {
      const { data } = await testChannel(id);
      if (data.ok) message.success(data.msg);
      else message.error(data.msg);
      refresh();
    } catch {
      message.error('检测未完成，请刷新重试');
    } finally {
      setTesting('');
    }
  };

  return (
    <Card>
      <Space wrap>
        自动检测
        <Select
          aria-label="自动检测"
          value={minutes}
          disabled={loading || saving}
          onChange={save}
          style={{ width: 140 }}
          options={[0, 5, 15, 30, 60].map((value) => ({
            value,
            label: value ? `每 ${value} 分钟` : '关闭',
          }))}
        />
        统计范围
        <Select
          aria-label="统计范围"
          value={days}
          onChange={setDays}
          disabled={saving}
          options={[1, 7, 30].map((value) => ({
            value,
            label: value === 1 ? '近 24 小时' : `近 ${value} 天`,
          }))}
        />
        <Button onClick={refresh} disabled={saving}>
          刷新
        </Button>
      </Space>
      <p>
        自动检测仅请求已启用渠道的模型列表。任务按最终渠道统计，切出次数按原渠道统计。展开可查看最近
        20 次检测。
      </p>
      <Table<Channel>
        dataSource={rows}
        loading={loading}
        rowKey="id"
        size="middle"
        scroll={{ x: 'max-content' }}
        expandable={{
          expandedRowRender: (r) => <History key={r.lastTestAt} id={r.id} />,
        }}
        columns={[
          { title: '渠道', dataIndex: 'name' },
          {
            title: '最近检测',
            render: (_, r) =>
              !r.status ? (
                <Tag>停用</Tag>
              ) : r.lastTestAt ? (
                <Tag color={r.lastTestOk ? 'success' : 'error'}>
                  {r.lastTestMsg}
                </Tag>
              ) : (
                '未检测'
              ),
          },
          {
            title: '检测时间',
            render: (_, r) => (r.lastTestAt ? time(r.lastTestAt) : '—'),
          },
          {
            title: '失败 / 检测',
            render: (_, r) => (r.checks ? `${r.failures} / ${r.checks}` : '—'),
          },
          {
            title: '平均耗时',
            render: (_, r) => (r.latency == null ? '—' : `${r.latency} ms`),
          },
          { title: '任务数', dataIndex: 'tasks' },
          { title: '已释放', dataIndex: 'released' },
          { title: '待核对', dataIndex: 'review' },
          { title: '切出次数', dataIndex: 'switches' },
          {
            title: '操作',
            render: (_, r) => (
              <Button
                type="link"
                loading={testing === r.id}
                disabled={!!testing}
                onClick={() => test(r.id)}
              >
                立即检测
              </Button>
            ),
          },
        ]}
      />
    </Card>
  );
}
