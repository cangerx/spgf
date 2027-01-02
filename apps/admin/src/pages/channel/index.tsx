import {
  CheckCircleOutlined,
  CloseCircleOutlined,
  PlusOutlined,
  ThunderboltOutlined,
} from '@ant-design/icons';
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
import { App, Button, Form, Popconfirm, Space, Tabs, Tag, Typography } from 'antd';
import { useRef, useState } from 'react';
import {
  createChannel,
  deleteChannel,
  listChannels,
  testChannel,
  updateChannel,
} from '@/services/spgf';

const TYPE_LABEL: Record<string, { text: string; color: string }> = {
  newapi: { text: 'New API', color: 'blue' },
  openai_compatible: { text: 'OpenAI 兼容', color: 'purple' },
  official: { text: '官方 API', color: 'green' },
  custom: { text: '自定义', color: 'default' },
};

import ChannelMonitor from './monitor';
import ChannelBalances from './balances';
import { useAccess } from '@umijs/max';
export default function ChannelPage() {
  const {isSuper} = useAccess();
  const [view, setView] = useState('channels');
  const actionRef = useRef<ActionType | undefined>(undefined);
  const { message } = App.useApp();
  const [form] = Form.useForm();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<any>(null);

  const handleTest = async (id: string) => {
    const res = await testChannel(id);
    if (res?.data?.ok) message.success(res.data.msg);
    else message.error(res?.data?.msg || '连通失败');
    actionRef.current?.reload();
  };

  const columns: ProColumns<any>[] = [
    { title: 'ID', dataIndex: 'id', width: 60, search: false },
    { title: '名称', dataIndex: 'name', width: 140 },
    {
      title: '类型',
      dataIndex: 'type',
      width: 120,
      valueEnum: {
        newapi: { text: 'New API' },
        openai_compatible: { text: 'OpenAI 兼容' },
        official: { text: '官方 API' },
        custom: { text: '自定义' },
      },
      render: (_, r) => {
        const t = TYPE_LABEL[r.type] || { text: r.type, color: 'default' };
        return <Tag color={t.color}>{t.text}</Tag>;
      },
    },
    {
      title: 'Base URL',
      dataIndex: 'baseUrl',
      ellipsis: true,
      search: false,
      render: (_, r) => <Typography.Text code>{r.baseUrl}</Typography.Text>,
    },
    {
      title: 'API Key',
      dataIndex: 'apiKeyMasked',
      width: 110,
      search: false,
      render: (_, r) => (r.hasApiKey ? <span>{r.apiKeyMasked}</span> : <Tag>未设置</Tag>),
    },
    {
      title: '状态',
      dataIndex: 'status',
      width: 80,
      search: false,
      render: (_, r) => (r.status === 1 ? <Tag color="success">启用</Tag> : <Tag>停用</Tag>),
    },
    { title: '绑定模型', dataIndex: 'modelCount', width: 90, search: false },
    {
      title: '最近测试',
      dataIndex: 'lastTestOk',
      width: 200,
      search: false,
      render: (_, r) =>
        r.lastTestAt ? (
          <Space size={4}>
            {r.lastTestOk ? (
              <CheckCircleOutlined style={{ color: '#52c41a' }} />
            ) : (
              <CloseCircleOutlined style={{ color: '#ff4d4f' }} />
            )}
            <span>{r.lastTestMsg}</span>
          </Space>
        ) : (
          <span style={{ color: '#999' }}>未测试</span>
        ),
    },
    {
      title: '操作',
      valueType: 'option',
      width: 200,
      render: (_, r) => [
        <Button
          key="test"
          type="link"
          size="small"
          icon={<ThunderboltOutlined />}
          onClick={() => handleTest(r.id)}
        >
          测试
        </Button>,
        <Button
          key="edit"
          type="link"
          size="small"
          onClick={() => {
            setEditing(r);
            form.setFieldsValue({ ...r, apiKey: '' });
            setOpen(true);
          }}
        >
          编辑
        </Button>,
        isSuper && <Popconfirm
          key="del"
          title="确定删除该渠道？"
          onConfirm={async () => {
            try {
              const res = await deleteChannel(r.id);
              if (res?.code === 0) message.success('已删除');
              actionRef.current?.reload();
            } catch (e: any) {
              message.error(e?.response?.data?.message || '删除失败');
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
    <PageContainer title="渠道管理">
      <Tabs
        activeKey={view}
        onChange={setView}
        items={[
          { key: 'channels', label: '渠道列表' },
          { key: 'monitor', label: '健康监控' },
          { key: 'balances', label: '上游余额' },
        ]}
      />
      {view === 'balances' ? <ChannelBalances /> : view === 'monitor' ? <ChannelMonitor /> : <ProTable<any>
        headerTitle={false}
        actionRef={actionRef}
        rowKey="id"
        size="middle"
        scroll={{ x: 'max-content' }}
        columns={columns}
        request={async (params) => {
          const res = await listChannels({
            current: params.current,
            pageSize: params.pageSize,
            keyword: params.name || params.baseUrl || '',
          });
          return { data: res?.data?.rows || [], total: res?.data?.total || 0, success: true };
        }}
        search={{ labelWidth: 'auto', filterType: 'light' }}
        options={{ reload: true, density: false, setting: true }}
        toolBarRender={() => [
          <Button
            key="add"
            type="primary"
            icon={<PlusOutlined />}
            onClick={() => {
              setEditing(null);
              form.resetFields();
              form.setFieldsValue({ type: 'newapi', status: 1 });
              setOpen(true);
            }}
          >
            新建渠道
          </Button>,
        ]}
        pagination={{ defaultPageSize: 10, showSizeChanger: true }}
        locale={{ emptyText: '暂无渠道' }}
      />}
      <ModalForm
          title={editing ? '编辑渠道' : '新建渠道'}
          form={form}
          width="min(560px, 94vw)"
          open={open}
          onOpenChange={setOpen}
          modalProps={{ destroyOnClose: true }}
          onFinish={async (values: any) => {
            const { id, ...data } = values;
            if (!editing && !data.apiKey) {
              message.error('新建渠道必须填写 API Key');
              return false;
            }
            try {
              const res = editing ? await updateChannel(editing.id, data) : await createChannel(data);
              if (res?.code === 0) {
                message.success('已保存');
                actionRef.current?.reload();
                return true;
              }
              return false;
            } catch (e: any) {
              message.error(e?.response?.data?.message || '保存失败');
              return false;
            }
          }}
        >
          <ProFormText name="name" label="渠道名称" rules={[{ required: true }]} placeholder="如：772 测试站" />
          <ProFormSelect
            name="type"
            label="渠道类型"
            options={Object.entries(TYPE_LABEL).map(([value, v]) => ({ value, label: v.text }))}
            rules={[{ required: true }]}
          />
          <ProFormText
            name="baseUrl"
            label="Base URL"
            rules={[{ required: true }]}
            placeholder="如 https://test.772.ee"
          />
          <ProFormText.Password
            name="apiKey"
            label="API Key"
            placeholder="编辑时留空表示不修改"
            extra={editing ? '更换密钥、渠道类型或地址会清空余额记录和监控设置。' : undefined}
            fieldProps={{ autoComplete: 'new-password' }}
          />
          <ProFormSelect
            name="status"
            label="状态"
            options={[
              { value: 1, label: '启用' },
              { value: 0, label: '停用' },
            ]}
          />
          <ProFormTextArea name="remark" label="备注" placeholder="可选" />
      </ModalForm>
    </PageContainer>
  );
}
