import {
  ProFormDigit,
  ProFormSelect,
  ProFormSwitch,
  ProFormText,
  ModalForm,
  ProTable,
  type ActionType,
  type ProColumns,
} from '@ant-design/pro-components';
import { App, Button, Descriptions, Tag } from 'antd';
import { request } from '@umijs/max';
import { useEffect, useRef, useState } from 'react';
import { API_BASE } from '@/services/ant-design-pro/api';

const base = `${API_BASE}/api/admin/payments`;
const money = (v: string) => `¥${Number(v).toFixed(2)}`;
const statuses: Record<string, any> = {
  pending: { text: '待支付', status: 'Processing' },
  paid: { text: '已支付', status: 'Success' },
  closed: { text: '已关闭', status: 'Default' },
};

function Settings() {
  const { message } = App.useApp();
  const [config, setConfig] = useState<any>();
  useEffect(() => {
    request(`${base}/config`).then(({ data }) => setConfig(data));
  }, []);
  if (!config) return null;
  return (
    <ModalForm
      open
      title="易支付配置"
      width="min(560px,94vw)"
      layout="horizontal"
      labelCol={{ span: 7 }}
      initialValues={config}
      modalProps={{ destroyOnClose: true, okText: '保存配置' }}
      onFinish={async (values) => {
        try {
          const payload = { ...values };
          if (!payload.key) delete payload.key;
          await request(`${base}/config`, {
            method: 'PUT',
            data: payload,
            skipErrorHandler: true,
          });
          message.success('已保存');
          return true;
        } catch (e: any) {
          message.error(e.response?.data?.message || '保存失败');
          return false;
        }
      }}
    >
      <Descriptions size="small" column={1} style={{ marginBottom: 16 }}>
        <Descriptions.Item label="商户密钥">
          {config.hasKey ? config.keyMask : '未配置'}
        </Descriptions.Item>
        <Descriptions.Item label="异步通知地址">
          {config.notifyUrl || '默认使用当前站点 /v1/payments/notify'}
        </Descriptions.Item>
      </Descriptions>
      <ProFormText
        name="gatewayUrl"
        label="支付网关"
        placeholder="https://xrpay.xymzf.cn"
        rules={[{ required: true }]}
        extra="幸运木易支付网关地址，不含 submit.php。"
      />
      <ProFormText
        name="pid"
        label="商户 ID"
        rules={[
          {
            required: true,
            pattern: /^\d{1,20}$/,
            message: '请输入数字商户号',
          },
        ]}
      />
      <ProFormText.Password
        name="key"
        label="商户密钥"
        placeholder={config.hasKey ? '留空保持原密钥' : '请输入商户密钥'}
        fieldProps={{ autoComplete: 'new-password' }}
        rules={[{ required: !config.hasKey }]}
        extra="仅服务端加密保存，不向浏览器返回明文。"
      />
      <ProFormText
        name="notifyUrl"
        label="异步通知 URL"
        placeholder="需为公网可访问的 HTTPS 地址"
      />
      <ProFormText
        name="returnUrl"
        label="同步跳转 URL"
        placeholder="支付完成后浏览器跳转地址"
      />
      <ProFormSwitch name="enabled" label="启用在线支付" />
    </ModalForm>
  );
}

function Orders() {
  const ref = useRef<ActionType | undefined>(undefined);
  const { message } = App.useApp();
  const columns: ProColumns<any>[] = [
    {
      title: '订单号',
      dataIndex: 'id',
      width: 195,
      ellipsis: true,
      copyable: true,
    },
    {
      title: '用户',
      search: false,
      render: (_, r) =>
        `${r.user?.nickname || r.user?.username || '用户'} #${r.userId}`,
    },
    { title: '套餐 / 商品', dataIndex: 'planName', search: false },
    {
      title: '支付金额',
      dataIndex: 'amount',
      search: false,
      renderText: money,
    },
    { title: '赠送金额', dataIndex: 'bonus', search: false, renderText: money },
    {
      title: '方式',
      dataIndex: 'type',
      valueEnum: { alipay: '支付宝', wxpay: '微信支付' },
    },
    {
      title: '状态',
      dataIndex: 'status',
      valueEnum: { pending: '待支付', paid: '已支付', closed: '已关闭' },
    },
    {
      title: '平台单号',
      dataIndex: 'tradeNo',
      width: 170,
      ellipsis: true,
      copyable: true,
      search: false,
    },
    {
      title: '创建时间',
      dataIndex: 'createdAt',
      valueType: 'dateTime',
      search: false,
    },
    {
      title: '到账时间',
      dataIndex: 'notifyAt',
      valueType: 'dateTime',
      search: false,
    },
    {
      title: '操作',
      valueType: 'option',
      fixed: 'right',
      render: (_, r) =>
        r.status === 'pending' ? (
          <Button
            type="link"
            onClick={async () => {
              try {
                await request(`${base}/orders/${r.id}/sync`, {
                  method: 'POST',
                  skipErrorHandler: true,
                });
                message.success('已向上游查询并补单');
                ref.current?.reload();
              } catch (e: any) {
                message.error(e.response?.data?.message || '上游未确认支付');
              }
            }}
          >
            补单
          </Button>
        ) : (
          <Tag>{statuses[r.status]?.text || r.status}</Tag>
        ),
    },
  ];
  return (
    <ProTable
      actionRef={ref}
      rowKey="id"
      columns={columns}
      size="middle"
      scroll={{ x: 'max-content' }}
      search={{ filterType: 'light' }}
      pagination={{ defaultPageSize: 20 }}
      request={async (params) => {
        const { data } = await request(`${base}/orders`, { params });
        return { data: data.rows, total: data.total, success: true };
      }}
    />
  );
}

export default function PaymentPanel({ view }: { view: string }) {
  return view === 'payment' ? <Settings /> : <Orders />;
}
