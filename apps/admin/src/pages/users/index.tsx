import { UserDetail } from '../operations';
import { PlusOutlined, UserOutlined } from '@ant-design/icons';
import {
  ModalForm,
  PageContainer,
  ProFormSelect,
  ProFormText,
  ProFormTextArea,
  ProTable,
  type ActionType,
  type ProColumns,
} from '@ant-design/pro-components';
import { App, Avatar, Button, Form, Popconfirm, Space, Tag, Tooltip, Typography } from 'antd';
import { useEffect, useRef, useState } from 'react';
import {
  createUser,
  deleteUser,
  listMemberTiers,
  listUsers,
  setUserStatus,
  setUserTier,
} from '@/services/spgf';

const fmtTime = (v?: string) => (v ? new Date(v).toLocaleString('zh-CN', { hour12: false }) : '—');

import { useAccess } from '@umijs/max';
export default function UsersPage() {
  const {canOperate,isSuper} = useAccess();
  const actionRef = useRef<ActionType | undefined>(undefined);
  const { message } = App.useApp();
  const [tiers, setTiers] = useState<any[]>([]);

  // 封禁弹窗
  const [banForm] = Form.useForm();
  const [banOpen, setBanOpen] = useState(false);
  const [banTarget, setBanTarget] = useState<any>(null);

  // 等级弹窗
  const [tierForm] = Form.useForm();
  const [tierOpen, setTierOpen] = useState(false);
  const [tierTarget, setTierTarget] = useState<any>(null);

  // 新建用户弹窗
  const [createForm] = Form.useForm();
  const [createOpen, setCreateOpen] = useState(false);

  useEffect(() => {
    listMemberTiers().then((res) => setTiers((res?.data || []).filter((t: any) => t.enabled)));
  }, []);

  const columns: ProColumns<any>[] = [
    { title: 'ID', dataIndex: 'id', width: 60, search: false },
    {
      title: '用户',
      dataIndex: 'nickname',
      width: 200,
      render: (_, r) => (
        <Space>
          <Avatar size={32} icon={<UserOutlined />} src={r.avatarUrl || undefined} style={{ backgroundColor: '#e6f4ff', color: '#1677ff' }} />
          <Space direction="vertical" size={0}>
            <UserDetail user={r} />
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              {r.username || r.phone || r.email || '—'}
            </Typography.Text>
          </Space>
        </Space>
      ),
    },
    {
      title: '手机号',
      dataIndex: 'phone',
      width: 120,
      search: false,
      render: (_, r) => r.phone || '—',
    },
    {
      title: '邮箱',
      dataIndex: 'email',
      ellipsis: true,
      search: false,
      render: (_, r) => r.email || '—',
    },
    {
      title: '会员等级',
      dataIndex: 'memberTierId',
      width: 110,
      valueType: 'select',
      valueEnum: Object.fromEntries(tiers.map(t => [t.id, { text: t.name }])),
      render: (_, r) =>
        r.memberTier ? <Tag color="blue">{r.memberTier.name}</Tag> : <Tag>免费版</Tag>,
    },
    {
      title: '状态',
      dataIndex: 'status',
      width: 100,
      valueEnum: {
        1: { text: '正常', status: 'Success' },
        0: { text: '已封禁', status: 'Error' },
      },
      render: (_, r) =>
        r.status === 1 ? (
          <Tag color="success">正常</Tag>
        ) : (
          <Tooltip title={r.banReason ? `原因：${r.banReason}` : '已封禁'}>
            <Tag color="error">已封禁</Tag>
          </Tooltip>
        ),
    },
    {
      title: '注册时间',
      dataIndex: 'createdAt',
      width: 160,
      search: false,
      render: (_, r) => fmtTime(r.createdAt),
    },
    {
      title: '最近登录',
      dataIndex: 'lastLoginAt',
      width: 160,
      search: false,
      render: (_, r) => fmtTime(r.lastLoginAt),
    },
    {
      title: '操作', hideInTable: !canOperate,
      valueType: 'option',
      width: 150,
      render: (_, r) => [
        r.status === 1 ? (
          <Button
            key="ban"
            type="link"
            size="small"
            danger
            onClick={() => {
              setBanTarget(r);
              banForm.resetFields();
              setBanOpen(true);
            }}
          >
            封禁
          </Button>
        ) : (
          <Popconfirm
            key="unban"
            title="确定解封该用户？"
            onConfirm={async () => {
              const res = await setUserStatus(r.id, { status: 1 });
              if (res?.code === 0) {
                message.success('已解封');
                actionRef.current?.reload();
              }
            }}
          >
            <Button type="link" size="small">
              解封
            </Button>
          </Popconfirm>
        ),
        <Button
          key="tier"
          type="link"
          size="small"
          onClick={() => {
            setTierTarget(r);
            tierForm.setFieldsValue({ memberTierId: r.memberTierId || undefined });
            setTierOpen(true);
          }}
        >
          等级
        </Button>,
        isSuper && <Popconfirm
          key="del"
          title={`确定删除用户「${r.nickname || r.username || r.phone || r.id}」？`}
          description="删除后不可恢复"
          onConfirm={async () => {
            const res = await deleteUser(r.id);
            if (res?.code === 0) {
              message.success('已删除');
              actionRef.current?.reload();
            }
          }}
        >
          <Button type="link" size="small" danger>
            删除
          </Button>
        </Popconfirm>,
      ],
    },
  ];

  return (
    <PageContainer title="用户管理">
      <ProTable<any>
        headerTitle={false}
        actionRef={actionRef}
        rowKey="id"
        size="middle"
        scroll={{ x: 'max-content' }}
        columns={columns}
        request={async (params) => {
          const res = await listUsers({
            current: params.current,
            pageSize: params.pageSize,
            keyword: params.nickname || '',
            status: params.status ?? '',
            memberTierId: params.memberTierId,
          });
          return { data: res?.data?.rows || [], total: res?.data?.total || 0, success: true };
        }}
        search={{ labelWidth: 'auto', filterType: 'light' }}
        options={{ reload: true, density: false, setting: true }}
        toolBarRender={() => !canOperate ? [] : [
          <Button
            key="add"
            type="primary"
            icon={<PlusOutlined />}
            onClick={() => {
              createForm.resetFields();
              setCreateOpen(true);
            }}
          >
            新建用户
          </Button>,
        ]}
        pagination={{ defaultPageSize: 10, showSizeChanger: true }}
        locale={{ emptyText: '暂无用户' }}
      />

      <ModalForm
        title="新建用户"
        form={createForm}
        width="min(520px, 94vw)"
        open={createOpen}
        onOpenChange={setCreateOpen}
        modalProps={{ destroyOnClose: true }}
        onFinish={async (values: any) => {
          if (!values.username && !values.phone && !values.email) {
            message.error('用户名、手机号、邮箱至少填一项');
            return false;
          }
          try {
            const res = await createUser(values);
            if (res?.code === 0) {
              message.success('已创建');
              actionRef.current?.reload();
              return true;
            }
            return false;
          } catch (e: any) {
            message.error(e?.response?.data?.message || '创建失败');
            return false;
          }
        }}
      >
        <ProFormText name="nickname" label="昵称" placeholder="可选" />
        <ProFormText name="username" label="用户名" placeholder="与手机号/邮箱至少填一项" />
        <ProFormText name="phone" label="手机号" placeholder="可选" />
        <ProFormText name="email" label="邮箱" placeholder="可选" />
        <ProFormText.Password name="password" label="密码" placeholder="可选，留空则只能第三方登录" fieldProps={{ autoComplete: 'new-password' }} />
        <ProFormSelect
          name="memberTierId"
          label="会员等级"
          allowClear
          placeholder="默认（免费版）"
          options={tiers.map((t) => ({ value: t.id, label: t.name }))}
        />
      </ModalForm>

      <ModalForm
        title={`封禁用户「${banTarget?.nickname || banTarget?.username || ''}」`}
        form={banForm}
        width="min(480px, 94vw)"
        open={banOpen}
        onOpenChange={setBanOpen}
        modalProps={{ destroyOnClose: true }}
        onFinish={async (values: any) => {
          const res = await setUserStatus(banTarget.id, { status: 0, banReason: values.banReason });
          if (res?.code === 0) {
            message.success('已封禁');
            actionRef.current?.reload();
            return true;
          }
          return false;
        }}
      >
        <ProFormTextArea
          name="banReason"
          label="封禁原因"
          placeholder="可选，将展示在用户详情与审计日志"
          fieldProps={{ rows: 3, maxLength: 200, showCount: true }}
        />
      </ModalForm>

      <ModalForm
        title={`设置会员等级「${tierTarget?.nickname || tierTarget?.username || ''}」`}
        form={tierForm}
        width="min(420px, 94vw)"
        open={tierOpen}
        onOpenChange={setTierOpen}
        modalProps={{ destroyOnClose: true }}
        onFinish={async (values: any) => {
          const res = await setUserTier(tierTarget.id, { memberTierId: values.memberTierId || null });
          if (res?.code === 0) {
            message.success('已保存');
            actionRef.current?.reload();
            return true;
          }
          return false;
        }}
      >
        <ProFormSelect
          name="memberTierId"
          label="会员等级"
          allowClear
          placeholder="清空为默认（免费版）"
          options={tiers.map((t) => ({
            value: t.id,
            label: `${t.name}（折扣 ${t.discount}）`,
          }))}
        />
      </ModalForm>
    </PageContainer>
  );
}
