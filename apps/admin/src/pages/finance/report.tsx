import { PageContainer, ProTable, type ProColumns } from '@ant-design/pro-components';
import { DatePicker, Segmented, Space, Tag } from 'antd';
import { request } from '@umijs/max';
import { useState } from 'react';
import dayjs from 'dayjs';
import { API_BASE } from '@/services/ant-design-pro/api';
const groups = {
  day: '日报',
  model: '模型',
  channel: '渠道',
  user: '用户',
  issues: '对账差异',
};
const amount = (v: string | null) =>
  v == null ? '—' : `¥${Number(v).toFixed(4)}`;
export default function FinanceReportPage() {
  return (
    <PageContainer>
      <FinanceReport />
    </PageContainer>
  );
}

function FinanceReport() {
  const [group, setGroup] = useState('day');
  const [range, setRange] = useState([
    dayjs().subtract(29, 'day').format('YYYY-MM-DD'),
    dayjs().format('YYYY-MM-DD'),
  ]);
  const issues = group === 'issues';
  const columns: ProColumns<any>[] = [
    {
      title: issues
        ? '异常任务号'
        : group === 'day'
        ? '日期（北京时间）'
        : groups[group as keyof typeof groups],
      dataIndex: 'bucket',
      copyable: issues,
      renderText: (v, r) =>
        group === 'channel' && r.channel ? `${r.channel} #${v}` : v,
    },
    { title: '模型', dataIndex: 'model', hideInTable: !issues },
    {
      title: '净充值',
      dataIndex: 'credit',
      hideInTable: !['day', 'user'].includes(group),
      renderText: amount,
    },
    { title: '已结算', dataIndex: 'settled' },
    { title: '消费收入', dataIndex: 'revenue', renderText: amount },
    { title: '已知成本', dataIndex: 'cost', renderText: amount },
    {
      title: '预估毛利',
      dataIndex: 'gross',
      tooltip: '仅统计已配置成本的结算任务',
      renderText: amount,
    },
    {
      title: '成本未知',
      dataIndex: 'missing',
      render: (_, r) =>
        r.missing ? <Tag color="orange">{r.missing} 笔</Tag> : '0',
    },
    {
      title: '账务差异',
      dataIndex: 'issues',
      render: (_, r) =>
        r.issues ? <Tag color="error">{r.issues} 笔</Tag> : '0',
    },
  ];
  return (
    <ProTable
      key={group}
      rowKey="bucket"
      columns={columns}
      size="middle"
      search={false}
      scroll={{ x: 'max-content' }}
      options={{ density: false, setting: false }}
      pagination={{ defaultPageSize: 20 }}
      params={{ group, start: range[0], end: range[1] }}
      tableExtraRender={() => (
        <Space wrap style={{ marginBottom: 12 }}>
          <Segmented
            value={group}
            options={Object.entries(groups).map(([value, label]) => ({
              value,
              label,
            }))}
            onChange={(v) => setGroup(String(v))}
          />
          <DatePicker.RangePicker
            allowClear={false}
            value={[dayjs(range[0]), dayjs(range[1])]}
            onChange={(_, values) => {
              if (values.every(Boolean)) setRange(values);
            }}
          />
        </Space>
      )}
      request={async (params) => {
        const { data } = await request(API_BASE + '/api/admin/finance/report', {
          params,
        });
        return { data: data.rows, total: data.total, success: true };
      }}
    />
  );
}
