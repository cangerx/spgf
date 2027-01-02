import { CreditCardOutlined, LinkOutlined } from '@ant-design/icons';
import { request } from '@umijs/max';
import { Form, Input, Switch } from 'antd';
import { useCallback, useState } from 'react';
import { API_BASE } from '@/services/ant-design-pro/api';
import { Panel, SettingsForm } from '../SettingsForm';

const configUrl = `${API_BASE}/api/admin/payments/config`;
type PaymentFields = {
  gatewayUrl: string;
  pid: string;
  key?: string;
  enabled: boolean;
  notifyUrl?: string;
  returnUrl?: string;
};
type PaymentResponse = {
  data: PaymentFields & { hasKey: boolean; keyMask?: string };
};

export default function PaymentSettings() {
  const [mask, setMask] = useState('');
  const [revision, setRevision] = useState(0);
  const load = useCallback(async () => {
    const { data } = await request<PaymentResponse>(configUrl, {
      skipErrorHandler: true,
    });
    setMask(data.hasKey ? data.keyMask || '已配置' : '');
    return { data };
  }, []);
  const save = async (values: PaymentFields) => {
    await request(configUrl, {
      method: 'PUT',
      data: { ...values, key: values.key || undefined },
      skipErrorHandler: true,
    });
    // 重新读取脱敏配置，并清空本次输入的商户密钥。
    setRevision((v) => v + 1);
  };
  return (
    <SettingsForm<PaymentFields>
      key={revision}
      title="支付设置"
      description="管理易支付商户和支付回调。在线订单与补单请前往财务管理。"
      submit="保存设置"
      load={load}
      save={save}
    >
      <Panel title="易支付商户" icon={<CreditCardOutlined />}>
        <Form.Item
          name="gatewayUrl"
          label="支付网关"
          rules={[{ required: true, message: '请填写支付网关' }]}
          extra="填写网关地址，不含 submit.php。"
        >
          <Input placeholder="https://xrpay.xymzf.cn" />
        </Form.Item>
        <Form.Item
          name="pid"
          label="商户 ID"
          rules={[
            {
              required: true,
              pattern: /^\d{1,20}$/,
              message: '请输入 1 至 20 位数字商户号',
            },
          ]}
        >
          <Input />
        </Form.Item>
        <Form.Item
          name="key"
          label="商户密钥"
          extra={mask ? `当前密钥：${mask}` : '密钥仅在服务端加密保存。'}
          rules={[{ required: !mask, message: '请输入商户密钥' }]}
        >
          <Input.Password
            autoComplete="new-password"
            maxLength={128}
            placeholder={mask ? '留空保持原密钥' : '请输入商户密钥'}
          />
        </Form.Item>
      </Panel>
      <Panel title="支付回调" icon={<LinkOutlined />}>
        <Form.Item
          name="notifyUrl"
          label="异步通知 URL"
          extra="留空默认使用当前站点的 /v1/payments/notify。"
        >
          <Input placeholder="需为公网可访问的 HTTPS 地址" />
        </Form.Item>
        <Form.Item name="returnUrl" label="同步跳转 URL">
          <Input placeholder="支付完成后浏览器跳转地址" />
        </Form.Item>
        <Form.Item name="enabled" label="启用在线支付" valuePropName="checked">
          <Switch aria-label="启用在线支付" />
        </Form.Item>
      </Panel>
    </SettingsForm>
  );
}
