import {
  ArrowRightOutlined,
  CheckCircleOutlined,
  ClockCircleOutlined,
  CloseCircleOutlined,
  CustomerServiceOutlined,
  FileImageOutlined,
  MessageOutlined,
  PlaySquareOutlined,
  ReloadOutlined,
  UserAddOutlined,
  VideoCameraOutlined,
} from '@ant-design/icons';
import { Area } from '@ant-design/plots';
import { useQuery } from '@tanstack/react-query';
import { Link, request } from '@umijs/max';
import { Alert, Button, Empty, Segmented, Skeleton, Tooltip } from 'antd';
import { useState } from 'react';
import { API_BASE } from '@/services/ant-design-pro/api';
import styles from './overview.css';

type Counts = {
  tasks: number;
  success: number;
  failed: number;
  joined: number;
};
type OverviewData = Counts & {
  users: number;
  updatedAt: string;
  previous: Counts;
  trend: (Counts & { date: string })[];
  popular: { model: string; total: number }[];
  kinds: { kind: string; total: number }[];
};

const metrics = [
  {
    key: 'tasks',
    label: '生成任务',
    icon: PlaySquareOutlined,
    color: '#306cff',
  },
  {
    key: 'success',
    label: '已完成',
    icon: CheckCircleOutlined,
    color: '#0ca88a',
  },
  {
    key: 'failed',
    label: '失败或取消',
    icon: CloseCircleOutlined,
    color: '#f26a51',
  },
  { key: 'joined', label: '新增用户', icon: UserAddOutlined, color: '#8556e8' },
] as const;
const kinds = [
  { key: 'video', name: '视频', icon: VideoCameraOutlined, color: '#306cff' },
  { key: 'image', name: '图片', icon: FileImageOutlined, color: '#8556e8' },
  { key: 'chat', name: '对话', icon: MessageOutlined, color: '#0ca88a' },
  {
    key: 'audio',
    name: '音频',
    icon: CustomerServiceOutlined,
    color: '#ed9533',
  },
];
const number = (n: number) => n.toLocaleString('zh-CN');
const percent = (n: number, total: number) =>
  total ? `${+((n * 100) / total).toFixed(1)}%` : '—';

function Metrics({ data }: { data: OverviewData }) {
  return (
    <div className={styles.metrics}>
      {metrics.map(({ key, label, icon: Icon, color }) => {
        const max = Math.max(1, ...data.trend.map((row) => row[key]));
        const diff = data[key] - data.previous[key];
        return (
          <section key={key} className={styles.panel}>
            <div className={styles.label}>
              <span style={{ color, background: `${color}16` }}>
                <Icon />
              </span>
              {label}
            </div>
            <div className={styles.row}>
              <strong>{number(data[key])}</strong>
              <div
                aria-hidden="true"
                className={styles.spark}
                style={{ color }}
              >
                {data.trend.map((row) => (
                  <i
                    key={row.date}
                    style={{
                      height: `${(row[key] * 100) / max}%`,
                      opacity: row[key] ? 0.85 : 0.22,
                    }}
                  />
                ))}
              </div>
            </div>
            <div className={styles.note}>
              较前 {data.trend.length} 天
              <b
                style={{
                  color: diff
                    ? diff > 0 === (key === 'failed')
                      ? '#cf4936'
                      : '#078368'
                    : undefined,
                }}
              >
                {diff ? (diff > 0 ? '+' : '') + number(diff) : '持平'}
              </b>
              {key === 'joined' && <span>累计 {number(data.users)}</span>}
            </div>
          </section>
        );
      })}
    </div>
  );
}

function Trend({ data }: { data: OverviewData }) {
  const [key, setKey] = useState<keyof Counts>('tasks');
  const metric = metrics.find((m) => m.key === key) ?? metrics[0];
  const peak = Math.max(...data.trend.map((row) => row[key]));
  return (
    <section className={styles.panel}>
      <div className={styles.row}>
        <h2>每日趋势</h2>
        <Segmented<keyof Counts>
          size="small"
          value={key}
          onChange={setKey}
          options={metrics.map((m) => ({
            label: m.key === 'tasks' ? '任务' : m.label,
            value: m.key,
          }))}
        />
      </div>
      <div className={styles.note}>
        日均 {+(data[key] / data.trend.length).toFixed(1)}
        {key === 'joined' ? ' 人' : ' 次'}
        <span>单日最高 {number(peak)}</span>
      </div>
      <Area
        paddingRight={22}
        key={key}
        height={234}
        data={data.trend.map((row) => ({
          date: row.date.slice(5).replace('-', '/'),
          value: row[key],
        }))}
        xField="date"
        yField="value"
        scale={{
          y: { domainMin: 0, domainMax: Math.max(4, peak), tickCount: 5 },
        }}
        axis={{
          x: {
            title: false,
            tick: false,
            labelAutoRotate: false,
            labelAutoHide: true,
            labelFilter: (_: string, i: number) =>
              data.trend.length < 30 || i % 6 === 0 || i === 29,
            labelFill: '#66758c',
          },
          y: { title: false, gridLineDash: [4, 4], labelFill: '#66758c' },
        }}
        style={{
          fill: `linear-gradient(-90deg, #fff 0%, ${metric.color} 100%)`,
          fillOpacity: 0.24,
        }}
        line={{
          style: { stroke: metric.color, lineWidth: 2.5 },
          tooltip: false,
        }}
        point={{
          size: 3,
          style: { fill: 'white', stroke: metric.color, lineWidth: 2 },
          tooltip: false,
        }}
        tooltip={{
          items: [{ field: 'value', name: metric.label, color: metric.color }],
        }}
      />
    </section>
  );
}

function TaskStatus({ data }: { data: OverviewData }) {
  const { tasks, success, failed } = data;
  const entries = [
    { name: '已完成', count: success, color: metrics[1].color },
    {
      name: '未结束',
      count: tasks - success - failed,
      color: metrics[0].color,
    },
    { name: '失败或取消', count: failed, color: metrics[2].color },
  ];
  let end = 0;
  const stops = entries.map(({ color, count }) => {
    const start = end;
    end += (100 * count) / (tasks || 1);
    return `${color} ${start}% ${end}%`;
  });
  return (
    <section className={styles.panel}>
      <div className={styles.row}>
        <h2>任务状态</h2>
        <Link to="/model-center/tasks">
          查看任务 <ArrowRightOutlined />
        </Link>
      </div>
      <div className={styles.status}>
        <Tooltip title="已完成 ÷（已完成 + 失败或取消），不含未结束的任务">
          <div
            className={styles.ring}
            style={{
              background: tasks
                ? `conic-gradient(${stops.join(',')})`
                : '#edf1f8',
            }}
          >
            <div>
              <strong>{percent(success, success + failed)}</strong>终态成功率
            </div>
          </div>
        </Tooltip>
        <div className={styles.legend}>
          {entries.map((item) => (
            <div key={item.name}>
              <i style={{ background: item.color }} />
              <span>{item.name}</span>
              <b>{number(item.count)}</b>
              {percent(item.count, tasks)}
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

function Usage({ data }: { data: OverviewData }) {
  const counts = new Map(data.kinds.map((k) => [k.kind, k.total]));
  const other =
    data.tasks - kinds.reduce((sum, k) => sum + (counts.get(k.key) || 0), 0);
  return (
    <>
      <section className={styles.panel}>
        <div className={styles.row}>
          <h2>模型用量排行</h2>
          <small>前 10 名</small>
        </div>
        {data.popular.length ? (
          <div className={styles.ranking}>
            <table>
              <thead>
                <tr>
                  <th>排名</th>
                  <th>模型</th>
                  <th>任务数</th>
                  <th>用量占比</th>
                </tr>
              </thead>
              <tbody>
                {data.popular.map(({ model, total }, i) => (
                  <tr key={model}>
                    <td>
                      <b>{i + 1}</b>
                    </td>
                    <td title={model}>{model}</td>
                    <td>{number(total)}</td>
                    <td>
                      <div className={styles.row}>
                        <div className={styles.track}>
                          <i
                            style={{ width: `${(100 * total) / data.tasks}%` }}
                          />
                        </div>
                        <span>{percent(total, data.tasks)}</span>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty description="所选时段暂无生成任务" />
        )}
      </section>
      <section className={styles.panel}>
        <div className={styles.row}>
          <h2>生成类型分布</h2>
          <small>共 {number(data.tasks)} 次</small>
        </div>
        {kinds.map(({ key, name, color, icon: Icon }) => {
          const total = counts.get(key) || 0;
          return (
            <div key={key} className={styles.kind}>
              <Icon style={{ color }} />
              {name}
              <div className={styles.track}>
                <i
                  style={{
                    background: color,
                    width: `${(total * 100) / (data.tasks || 1)}%`,
                  }}
                />
              </div>
              <b>{number(total)}</b>
              {percent(total, data.tasks)}
            </div>
          );
        })}
        {other > 0 && (
          <small>
            其他类型 {number(other)} 次 · {percent(other, data.tasks)}
          </small>
        )}
      </section>
    </>
  );
}

export default function Overview() {
  const [days, setDays] = useState(7);
  const { data, isFetching, isError, refetch } = useQuery({
    queryKey: ['operations-overview', days],
    queryFn: async () =>
      (
        await request<{ data: OverviewData }>(
          `${API_BASE}/api/admin/ops/overview`,
          { params: { days } },
        )
      ).data,
    retry: false,
  });
  return (
    <div className={styles.overview}>
      <div className={styles.row}>
        <div>
          <h1>运营概览</h1>
          {data && (
            <div className={styles.note}>
              {data.trend[0].date} 至 {data.trend[days - 1].date}
              <span>
                <ClockCircleOutlined />{' '}
                {new Date(data.updatedAt).toLocaleTimeString('zh-CN', {
                  timeZone: 'Asia/Shanghai',
                })}{' '}
                更新
              </span>
            </div>
          )}
        </div>
        <div className={styles.actions}>
          <Segmented<number>
            value={days}
            onChange={setDays}
            options={[7, 14, 30].map((n) => ({
              value: n,
              label: `近 ${n} 天`,
            }))}
          />
          <Button
            aria-label="刷新概览"
            icon={<ReloadOutlined />}
            loading={isFetching}
            onClick={() => refetch()}
          />
        </div>
      </div>
      {isError && (
        <Alert
          showIcon
          type="error"
          title={
            data ? '刷新失败，当前展示上次加载的数据' : '统计加载失败，请重试'
          }
        />
      )}
      {data ? (
        <>
          <Metrics data={data} />
          <div className={styles.panels}>
            <Trend data={data} />
            <TaskStatus data={data} />
            <Usage data={data} />
          </div>
        </>
      ) : (
        isFetching && <Skeleton active paragraph={{ rows: 8 }} />
      )}
    </div>
  );
}
