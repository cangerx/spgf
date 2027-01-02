import {
  CheckCircleOutlined,
  CloudServerOutlined,
  CloseCircleOutlined,
  PlusOutlined,
  StarOutlined,
  ThunderboltOutlined,
} from '@ant-design/icons';
import {
  ModalForm,
  PageContainer,
  ProFormRadio,
  ProFormText,
  ProFormTextArea,
  ProTable,
  type ActionType,
  type ProColumns,
} from '@ant-design/pro-components';
import { App, Button, Col, Dropdown, Form, Image, Popconfirm, Row, Space, Tabs, Tag, Tooltip, Typography } from 'antd';
import { useRef, useState } from 'react';
import {
  createStorageChannel,
  deleteStorageChannel,
  deleteUpload,
  listStorageChannels,
  listUploads,
  setStorageChannelDefault,
  testStorageChannel,
  updateStorageChannel,
} from '@/services/spgf';

const TYPE_LABEL: Record<string, { text: string; color: string }> = {
  local: { text: '本地存储', color: 'default' },
  s3: { text: 'S3 兼容', color: 'blue' },
};

const PURPOSE_LABEL: Record<string, string> = {
  references: '参考素材',
  generated: '生成结果',
  'audit-evidence': '审核凭证',
};

const fmtSize = (n?: number) => {
  if (n == null) return '-';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(2)} MB`;
};

const fmtTime = (v?: string) => (v ? new Date(v).toLocaleString('zh-CN', { hour12: false }) : '-');

import PolicyPanel from './policy';
import { useAccess } from '@umijs/max';
export default function StoragePage() {
  const {isSuper} = useAccess();
  const actionRef = useRef<ActionType | undefined>(undefined);
  const uploadRef = useRef<ActionType | undefined>(undefined);
  const { message, modal } = App.useApp();
  const [form] = Form.useForm();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<any>(null);
  const [channelNames, setChannelNames] = useState<Record<string, string>>({});
  const [usage, setUsage] = useState({ count: 0, bytes: 0 });
  const [tab, setTab] = useState('channels');
  const type = Form.useWatch('type', form);

  const handleTest = async (id: string) => {
    try {
      const res = await testStorageChannel(id);
      if (res?.data?.ok) message.success(res.data.msg);
      else message.error(res?.data?.msg || '连通失败');
    } catch (e: any) {
      message.error(e?.response?.data?.message || '测试失败');
    }
    actionRef.current?.reload();
  };

  const channelColumns: ProColumns<any>[] = [
    {
      title: '名称',
      dataIndex: 'name',
      width: 150,
      render: (_, r) => (
        <Space size={6}>
          <span>{r.name}</span>
          {r.isDefault && <Tag color="gold">默认</Tag>}
        </Space>
      ),
    },
    {
      title: '类型',
      dataIndex: 'type',
      width: 100,
      render: (_, r) => {
        const t = TYPE_LABEL[r.type] || { text: r.type, color: 'default' };
        return <Tag color={t.color}>{t.text}</Tag>;
      },
    },
    {
      title: 'Endpoint',
      dataIndex: 'endpoint',
      ellipsis: true,
      search: false,
      render: (_, r) =>
        r.type === 'local' ? (
          <Typography.Text type="secondary">本机磁盘</Typography.Text>
        ) : (
          <Typography.Text code>{r.endpoint || '-'}</Typography.Text>
        ),
    },
    {
      title: 'Bucket',
      dataIndex: 'bucket',
      width: 120,
      search: false,
      render: (_, r) => r.bucket || '-',
    },
    {
      title: '访问密钥',
      dataIndex: 'secretKeyMasked',
      width: 100,
      search: false,
      render: (_, r) =>
        r.type === 'local' ? '-' : r.hasSecretKey ? <span>{r.secretKeyMasked}</span> : <Tag>未设置</Tag>,
    },
    {
      title: '状态',
      dataIndex: 'status',
      width: 70,
      search: false,
      render: (_, r) => (r.status === 1 ? <Tag color="success">启用</Tag> : <Tag>停用</Tag>),
    },
    {
      title: '最近测试',
      dataIndex: 'lastTestOk',
      width: 170,
      ellipsis: true,
      search: false,
      render: (_, r) =>
        r.lastTestAt ? (
          <Space size={4}>
            {r.lastTestOk ? (
              <CheckCircleOutlined style={{ color: '#52c41a' }} />
            ) : (
              <CloseCircleOutlined style={{ color: '#ff4d4f' }} />
            )}
            <Tooltip title={r.lastTestMsg}>
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', display: 'inline-block', maxWidth: 130 }}>
                {r.lastTestMsg}
              </span>
            </Tooltip>
          </Space>
        ) : (
          <span style={{ color: '#999' }}>未测试</span>
        ),
    },
    {
      title: '操作',
      valueType: 'option',
      fixed: 'right',
      width: 150,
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
            form.resetFields();
            form.setFieldsValue({ ...r, secretKey: '' });
            setOpen(true);
          }}
        >
          编辑
        </Button>,
        <Dropdown
          key="more"
          trigger={['click']}
          menu={{
            items: [
              ...(r.isDefault
                ? []
                : [{ key: 'default', icon: <StarOutlined />, label: '设为默认' }]),
              ...(isSuper ? [{ key: 'del', danger: true, label: '删除' }] : []),
            ],
            onClick: ({ key }) => {
              if (key === 'default') {
                setStorageChannelDefault(r.id)
                  .then((res) => res?.code === 0 && message.success('已设为默认存储'))
                  .catch((e: any) => message.error(e?.response?.data?.message || '操作失败'))
                  .finally(() => actionRef.current?.reload());
              }
              if (key === 'del') {
                modal.confirm({
                  title: '确定删除该存储渠道？',
                  onOk: async () => {
                    try {
                      const res = await deleteStorageChannel(r.id);
                      if (res?.code === 0) message.success('已删除');
                    } catch (e: any) {
                      message.error(e?.response?.data?.message || '删除失败');
                    }
                    actionRef.current?.reload();
                  },
                });
              }
            },
          }}
        >
          <Button type="link" size="small">
            更多
          </Button>
        </Dropdown>,
      ],
    },
  ];

  const uploadColumns: ProColumns<any>[] = [
    { title: 'ID', dataIndex: 'id', width: 60, search: false },
    {
      title: '预览',
      dataIndex: 'url',
      width: 70,
      search: false,
      render: (_, r) =>
        r.mime?.startsWith('image/') ? (
          <Image src={r.url} width={44} height={44} style={{ objectFit: 'cover', borderRadius: 4 }} />
        ) : (
          <CloudServerOutlined style={{ fontSize: 20, color: '#999' }} />
        ),
    },
    {
      title: '文件',
      dataIndex: 'filename',
      width: 150,
      ellipsis: true,
      render: (_, r) => r.filename || r.key.split('/').pop(),
    },
    {
      title: '用户 ID',
      dataIndex: 'uploaderId',
      width: 100,
    },
    {
      title: '存储渠道',
      dataIndex: 'channelId',
      width: 140,
      valueType: 'select',
      valueEnum: { local: '本地默认', ...channelNames },
      render: (_, r) => r.channelId ? channelNames[r.channelId] || `#${r.channelId}` : '本地默认',
    },
    {
      title: '用途',
      dataIndex: 'purpose',
      width: 100,
      valueEnum: {
        references: { text: '参考素材' },
        generated: { text: '生成结果' },
        'audit-evidence': { text: '审核凭证' },
      },
      render: (_, r) => <Tag>{PURPOSE_LABEL[r.purpose] || r.purpose}</Tag>,
    },
    {
      title: '素材类型',
      dataIndex: 'kind',
      valueEnum: { image: '图片', video: '视频', audio: '音频' },
      width: 100,
    },
    {
      title: '格式',
      dataIndex: 'mime',
      width: 100,
      search: false,
    },
    {
      title: '大小',
      dataIndex: 'size',
      width: 90,
      search: false,
      render: (_, r) => fmtSize(r.size),
    },
    {
      title: '有效状态',
      dataIndex: 'state',
      valueEnum: { active: '有效', expired: '已过期' },
      width: 110,
      render: (_, r) => r.expired ? <Tag color="warning">已过期</Tag> : <Tag color="success">有效</Tag>,
    },
    {
      title: '过期时间',
      dataIndex: 'expiresAt',
      width: 150,
      search: false,
      render: (_, r) => fmtTime(r.expiresAt),
    },
    {
      title: '上传时间',
      dataIndex: 'createdAt',
      width: 150,
      search: false,
      render: (_, r) => fmtTime(r.createdAt),
    },
    {
      title: '操作',
      valueType: 'option',
      fixed: 'right',
      width: 110,
      render: (_, r) => [
        <Button key="open" type="link" size="small" href={r.url} target="_blank">
          查看
        </Button>,
        <Popconfirm
          key="del"
          title="删除记录并清理文件？"
          onConfirm={async () => {
            try {
              const res = await deleteUpload(r.id);
              if (res?.code === 0) message.success('已删除');
            } catch (e: any) {
              message.error(e?.response?.data?.message || '删除失败');
            }
            uploadRef.current?.reload();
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
    <PageContainer title="对象存储">
      <Tabs
        activeKey={tab}
        onChange={(k) => {
          setTab(k);
          if (k === 'uploads') uploadRef.current?.reload();
        }}
        items={[
          {
            key: 'channels',
            label: '存储渠道',
            children: (
              <ProTable<any>
                headerTitle={false}
                actionRef={actionRef}
                rowKey="id"
                size="middle"
                scroll={{ x: 'max-content' }}
                columns={channelColumns}
                request={async () => {
                  const res = await listStorageChannels();
                  setChannelNames(Object.fromEntries((res?.data || []).map((row: {id: string; name: string}) => [row.id, row.name])));
                  return { data: res?.data || [], total: res?.data?.length || 0, success: true };
                }}
                search={false}
                options={{ reload: true, density: false, setting: true }}
                toolBarRender={() => [
                  <Button
                    key="add"
                    type="primary"
                    icon={<PlusOutlined />}
                    onClick={() => {
                      setEditing(null);
                      form.resetFields();
                      form.setFieldsValue({ type: 's3', region: 'auto', status: 1, isDefault: false });
                      setOpen(true);
                    }}
                  >
                    新建存储
                  </Button>,
                ]}
                pagination={false}
                locale={{ emptyText: '暂无存储渠道' }}
              />
            ),
          },
          {
            key: 'policy',
            label: '上传策略',
            children: <PolicyPanel />,
          },
          {
            key: 'uploads',
            label: '上传记录',
            children: (
              <ProTable<any>
                headerTitle={`筛选结果  ${usage.count} 个文件 · ${fmtSize(usage.bytes)}`}
                actionRef={uploadRef}
                rowKey="id"
                size="middle"
                scroll={{ x: 'max-content' }}
                columns={uploadColumns}
                request={async (params) => {
                  const res = await listUploads({
                    current: params.current,
                    pageSize: params.pageSize,
                    purpose: params.purpose,
                    filename: params.filename?.trim(),
                    kind: params.kind,
                    uploaderId: params.uploaderId?.trim(),
                    channelId: params.channelId,
                    state: params.state,
                  });
                  setUsage({ count: res.data.total, bytes: res.data.bytes });
                  return {
                    data: res?.data?.rows || [],
                    total: res?.data?.total || 0,
                    success: true,
                  };
                }}
                search={{ labelWidth: 'auto', filterType: 'light' }}
                options={{ reload: true, density: false, setting: true }}
                pagination={{ defaultPageSize: 10, showSizeChanger: true }}
                locale={{ emptyText: '暂无上传记录' }}
              />
            ),
          },
        ]}
      />
      <ModalForm
        title={editing ? '编辑存储' : '新建存储'}
        form={form}
        width="min(580px, 94vw)"
        open={open}
        onOpenChange={setOpen}
        modalProps={{ destroyOnClose: true, style: { top: 40 } }}
        onFinish={async (values: any) => {
          const data = { ...values };
          if (!editing && data.type === 's3' && !data.secretKey) {
            message.error('请填写 Secret Key');
            return false;
          }
          try {
            const res = editing
              ? await updateStorageChannel(editing.id, data)
              : await createStorageChannel(data);
            if (res?.code === 0) {
              message.success('渠道已保存，正在测试连接');
              await handleTest(res.data.id);
              return true;
            }
            return false;
          } catch (e: any) {
            message.error(e?.response?.data?.message || '保存失败');
            return false;
          }
        }}
      >
        <ProFormText
          name="name"
          label="存储名称"
          rules={[{ required: true }]}
          placeholder="如：七牛 / 阿里云 OSS / 本地存储"
        />
        <ProFormRadio.Group
          name="type"
          label="存储类型"
          options={[
            { value: 's3', label: 'S3 兼容' },
            { value: 'local', label: '本地存储' },
          ]}
        />
        {(type === 's3' || (!type && editing?.type === 's3')) && (
          <>
            <ProFormText
              name="endpoint"
              label="Endpoint"
              rules={[{ required: true }]}
              placeholder="如 https://s3.amazonaws.com 或 https://oss-cn-hangzhou.aliyuncs.com"
            />
            <Row gutter={12}>
              <Col xs={24} sm={12}>
                <ProFormText name="region" label="Region" placeholder="auto" />
              </Col>
              <Col xs={24} sm={12}>
                <ProFormText
                  name="bucket"
                  label="Bucket"
                  rules={[{ required: true }]}
                  placeholder="存储桶名称"
                />
              </Col>
            </Row>
            <Row gutter={12}>
              <Col xs={24} sm={12}>
                <ProFormText
                  name="accessKeyId"
                  label="Access Key ID"
                  rules={[{ required: true }]}
                />
              </Col>
              <Col xs={24} sm={12}>
                <ProFormText.Password
                  name="secretKey"
                  label="Secret Access Key"
                  placeholder={editing ? '留空表示不修改' : ''}
                  fieldProps={{ autoComplete: 'new-password' }}
                />
              </Col>
            </Row>
          </>
        )}
        <Row gutter={12}>
          <Col xs={24} sm={14}>
            <ProFormText
              name="publicBaseUrl"
              label="公开访问域名"
              placeholder={
                type === 'local' ? '可选，如 http://127.0.0.1:8000/uploads' : '可选，如 https://cdn.example.com'
              }
            />
          </Col>
          <Col xs={24} sm={10}>
            <ProFormRadio.Group
              name="status"
              label="状态"
              options={[
                { value: 1, label: '启用' },
                { value: 0, label: '停用' },
              ]}
            />
          </Col>
        </Row>
        <ProFormTextArea name="remark" label="备注" placeholder="可选" />
      </ModalForm>
    </PageContainer>
  );
}
