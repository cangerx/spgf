import {
  PageContainer,
  ProTable,
  ModalForm,
  ProFormText,
  ProFormDigit,
  ProFormSwitch,
  type ActionType,
  type ProColumns,
} from '@ant-design/pro-components';
import {
  App,
  Button,
  Card,
  Col,
  Row,
  Statistic,
  Table,
  Tag,
  Drawer,
  Descriptions,
  Alert,
  Spin,
} from 'antd';
import { request, useLocation } from '@umijs/max';
import { useEffect, useRef, useState } from 'react';
import { API_BASE } from '@/services/ant-design-pro/api';
const base = API_BASE + '/api/admin/ops/';
const statuses = {
  submitted: '已提交',
  queued: '排队中',
  in_progress: '生成中',
  running: '执行中',
  completed: '已完成',
  succeeded: '成功',
  failed: '失败',
  cancelled: '已取消',
};
const titles: Record<string, string> = {
  tiers: '会员等级',
  plans: '充值套餐',
  tasks: '生成任务',
  logs: '操作日志',
};
function useData(path: string) {
  const [data, set] = useState<any>();
  useEffect(() => {
    let live = true;
    request(base + path)
      .then((r) => {
        if (live) set(r.data);
      })
      .catch(() => {
        if (live) set(null);
      });
    return () => {
      live = false;
    };
  }, [path]);
  return data;
}
function Overview() {
  const d = useData('overview');
  return (
    <PageContainer title="运营概览">
      {!d ? (
        d === null ? (
          <Alert type="error" title="统计加载失败" />
        ) : (
          <Spin />
        )
      ) : (
        <>
          <Row gutter={[16, 16]}>
            {Object.entries({
              总用户: d.users,
              '近 7 天新增': d.joined,
              '近 7 天任务': d.tasks,
              已完成: d.success,
              失败或取消: d.failed,
              终态成功率:
                d.success + d.failed
                  ? `${((100 * d.success) / (d.success + d.failed)).toFixed(
                      1
                    )}%`
                  : '—',
            }).map(([title, value]) => (
              <Col key={title} xs={12} md={8} xl={4}>
                <Card size="small">
                  <Statistic title={title} value={String(value)} />
                </Card>
              </Col>
            ))}
          </Row>
          <Card title="近 7 天模型用量" style={{ marginTop: 16 }}>
            <Table
              size="small"
              rowKey="model"
              pagination={false}
              dataSource={d.popular}
              columns={[
                { title: '模型', dataIndex: 'model' },
                { title: '任务数', dataIndex: 'total', align: 'right' },
              ]}
            />
          </Card>
        </>
      )}
    </PageContainer>
  );
}
function Profile({ user }: any) {
  const d = useData('user/' + user.id);
  return (
    <>
      <Descriptions
        column={1}
        size="small"
        items={Object.entries({
          '用户 ID': user.id,
          用户名: user.username,
          昵称: user.nickname,
          手机号: user.phone,
          邮箱: user.email,
          等级: user.memberTier?.name || '未指定',
          封禁原因: user.banReason,
          ...(d?.entries ? { 余额: '¥' + d.balance } : {}),
        }).map(([label, value]) => ({
          key: label,
          label,
          children: String(value || '—'),
        }))}
      />
      {!d ? (
        d === null ? (
          <Alert type="error" title="记录加载失败" />
        ) : (
          <Spin />
        )
      ) : (
        <>
          <h3>最近 10 条生成任务</h3>
          <Table
            size="small"
            rowKey="id"
            pagination={false}
            dataSource={d.tasks}
            columns={[
              { title: '模型', dataIndex: 'modelKey' },
              {
                title: '状态',
                render: (_, r: any) =>
                  statuses[r.status as keyof typeof statuses] || r.status,
              },
              {
                title: '时间',
                render: (_, r: any) => new Date(r.createdAt).toLocaleString(),
              },
            ]}
          />
          {d.entries && (
            <>
              <h3>最近 10 条账户流水</h3>
              <Table
                size="small"
                rowKey="id"
                pagination={false}
                dataSource={d.entries}
                columns={[
                  {
                    title: '凭证 / 原单',
                    ellipsis: true,
                    render: (_, r: any) => r.receipt || r.reversalOf,
                  },
                  { title: '金额（元）', dataIndex: 'amount' },
                  {
                    title: '时间',
                    render: (_, r: any) =>
                      new Date(r.createdAt).toLocaleString(),
                  },
                ]}
              />
            </>
          )}
        </>
      )}
    </>
  );
}
export function UserDetail({ user }: any) {
  const [open, set] = useState(false);
  return (
    <>
      <Button
        type="link"
        style={{ padding: 0, height: 'auto' }}
        onClick={() => set(true)}
      >
        {user.nickname || user.username || '未命名'}
      </Button>
      {open && (
        <Drawer
          open
          title="用户详情"
          size="min(620px, 96vw)"
          onClose={() => set(false)}
        >
          <Profile user={user} />
        </Drawer>
      )}
    </>
  );
}
function Records({ view }: { view: string }) {
  const ref = useRef<ActionType | undefined>(undefined);
  const { message } = App.useApp();
  const [edit, set] = useState<any>();
  const tier = view === 'tiers',
    config = tier || view === 'plans',
    logs = view === 'logs';
  const columns: ProColumns<any>[] = config
    ? [
        { title: '名称', dataIndex: 'name' },
        ...(tier
          ? [
              { title: '编码', dataIndex: 'newApiGroup' },
              { title: '折扣系数', dataIndex: 'discount' },
            ]
          : [
              { title: '充值（元）', dataIndex: 'amount' },
              { title: '赠送（元）', dataIndex: 'bonus' },
            ]),
        { title: '排序', dataIndex: 'sort' },
        {
          title: '状态',
          render: (_, r) => (
            <Tag color={r.enabled ? 'green' : 'default'}>
              {r.enabled ? '启用' : '停用'}
            </Tag>
          ),
        },
        {
          title: '操作',
          valueType: 'option',
          fixed: 'right',
          render: (_, r) => (
            <Button type="link" onClick={() => set(r)}>
              编辑
            </Button>
          ),
        },
      ]
    : logs
    ? [
        {
          title: '时间',
          dataIndex: 'createdAt',
          valueType: 'dateTime',
          search: false,
        },
        {
          title: '管理员',
          dataIndex: 'username',
          render: (_, r) => `${r.adminUser.username} (#${r.adminId})`,
        },
        { title: '操作', dataIndex: 'action' },
        { title: '对象', dataIndex: 'targetType' },
        { title: '对象 ID', dataIndex: 'targetId', copyable: true },
        { title: 'IP', dataIndex: 'ip' },
      ]
    : [
        {
          title: '任务号',
          dataIndex: 'id',
          width: 200,
          ellipsis: true,
          copyable: true,
        },
        { title: '用户 ID', dataIndex: 'userId' },
        { title: '模型', dataIndex: 'modelKey' },
        {
          title: '渠道',
          dataIndex: 'channel',
          search: false,
          render: (_, r) =>
            r.meta?.failovers?.length
              ? `${r.channel}（切换 ${r.meta.failovers.length} 次）`
              : r.channel || '—',
        },
        { title: '状态', dataIndex: 'status', valueEnum: statuses },
        {
          title: '时长 / 数量',
          search: false,
          render: (_, r) =>
            r.meta?.seconds
              ? `${r.meta.seconds} 秒`
              : r.meta?.count
              ? `${r.meta.count} 张`
              : '—',
        },
        {
          title: '提交时间',
          dataIndex: 'createdAt',
          valueType: 'dateTime',
          search: false,
        },
        {
          title: '更新时间',
          dataIndex: 'updatedAt',
          valueType: 'dateTime',
          search: false,
        },
      ];
  return (
    <PageContainer title={titles[view]}>
      <ProTable<any>
        actionRef={ref}
        rowKey="id"
        size="middle"
        scroll={{ x: 'max-content' }}
        columns={columns}
        search={config ? false : { filterType: 'light' }}
        pagination={config ? false : { defaultPageSize: 20 }}
        expandable={
          config
            ? undefined
            : {
                expandedRowRender: (r) => (
                  <pre
                    style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}
                  >
                    {JSON.stringify(
                      logs
                        ? r.detail
                        : {
                            任务号: r.id,
                            类型: r.kind,
                            切换记录: r.meta?.failovers?.map(
                              (item: { from: string; to: string; reason: string }) =>
                                `${item.from} → ${item.to}（${item.reason}）`
                            ),
                            参数: { ...r.meta, failovers: undefined },
                            失败原因: r.error || '—',
                          },
                      null,
                      2
                    )}
                  </pre>
                ),
              }
        }
        request={async (params) => {
          const { data } = await request(
            logs ? API_BASE + '/api/admin/audit-logs' : base + view,
            { params }
          );
          return {
            data: config ? data : data.rows,
            total: config ? data.length : data.total,
            success: true,
          };
        }}
        toolBarRender={() =>
          config
            ? [
                <Button
                  type="primary"
                  key="add"
                  onClick={() =>
                    set({ enabled: false, sort: 0, bonus: 0, discount: 1 })
                  }
                >
                  新建{titles[view]}
                </Button>,
              ]
            : []
        }
      />
      {edit && (
        <ModalForm
          open
          title={(edit.id ? '编辑' : '新建') + titles[view]}
          width="min(460px,94vw)"
          initialValues={edit}
          onOpenChange={(v) => {
            if (!v) set(undefined);
          }}
          onFinish={async (values) => {
            try {
              await request(base + view, {
                method: 'POST',
                data: { ...values, id: edit.id },
                skipErrorHandler: true,
              });
              message.success('已保存');
              ref.current?.reload();
              return true;
            } catch (e: any) {
              message.error(e.response?.data?.message || '保存失败');
              return false;
            }
          }}
        >
          <ProFormText
            name="name"
            label="名称"
            rules={[{ required: true, whitespace: true, max: 50 }]}
          />
          {tier ? (
            <>
              <ProFormText
                name="newApiGroup"
                label="等级编码"
                disabled={!!edit.id}
                rules={[
                  {
                    required: true,
                    pattern: /^[a-z][a-z0-9_-]{0,31}$/,
                    message: '小写字母开头，可含数字、横线和下划线',
                  },
                ]}
              />
              <ProFormDigit
                name="discount"
                label="折扣系数"
                min={0.01}
                max={1}
                fieldProps={{ precision: 2, step: 0.01 }}
                rules={[{ required: true }]}
              />
            </>
          ) : (
            <>
              <ProFormDigit
                name="amount"
                label="充值金额（元）"
                min={0.01}
                fieldProps={{ precision: 2 }}
                rules={[{ required: true }]}
              />
              <ProFormDigit
                name="bonus"
                label="赠送金额（元）"
                min={0}
                fieldProps={{ precision: 2 }}
                rules={[{ required: true }]}
              />
            </>
          )}
          <ProFormDigit
            name="sort"
            label="排序"
            min={0}
            max={99999}
            fieldProps={{ precision: 0 }}
            rules={[{ required: true }]}
          />
          <ProFormSwitch name="enabled" label="启用" />
        </ModalForm>
      )}
    </PageContainer>
  );
}
export default function Operations() {
  const view = useLocation().pathname.split('/').filter(Boolean).pop()!;
  return view === 'overview' ? (
    <Overview />
  ) : (
    <Records key={view} view={view} />
  );
}
