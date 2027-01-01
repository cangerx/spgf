import {
  PageContainer,
  ProForm,
  ProFormText,
  ProFormTextArea,
} from '@ant-design/pro-components';
import { App, Card, Form } from 'antd';
import { useEffect, useState } from 'react';
import { getSettings, updateSettings } from '@/services/spgf';

export default function SiteSettingsPage() {
  const { message } = App.useApp();
  const [form] = Form.useForm();
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    getSettings()
      .then((res) => {
        if (res?.code === 0) form.setFieldsValue(res.data);
      })
      .finally(() => setLoading(false));
  }, []);

  return (
    <PageContainer title="基础信息设置">
      <Card style={{ maxWidth: 720 }}>
        <ProForm
          form={form}
          loading={loading}
          layout="vertical"
          onFinish={async (values: any) => {
            const res = await updateSettings(values);
            if (res?.code === 0) {
              message.success('已保存');
              return true;
            }
            return false;
          }}
          submitter={{
            searchConfig: { submitText: '保存设置' },
            resetButtonProps: { style: { display: 'none' } },
          }}
        >
          <ProFormText
            name="siteName"
            label="站点名称"
            rules={[{ required: true, message: '请输入站点名称' }]}
            placeholder="如：视频工坊"
          />
          <ProFormText name="siteDescription" label="站点描述" placeholder="一句话介绍" />
          <ProFormText name="siteLogo" label="Logo URL" placeholder="图片直链，留空用默认图标" fieldProps={{ type: 'url' }} />
          <ProFormTextArea
            name="announcement"
            label="全站公告"
            placeholder="可选"
            fieldProps={{ rows: 3, maxLength: 200, showCount: true }}
          />
          <ProFormText name="icp" label="ICP 备案号" placeholder="如：粤ICP备xxxxxxxx号" />
          <ProFormText name="contactEmail" label="客服邮箱" placeholder="如：support@example.com" />
          <ProFormText name="contactWechat" label="客服微信 / QQ" placeholder="可选" />
          <ProFormText name="copyright" label="版权信息" placeholder="如：© 2027 视频工坊" />
        </ProForm>
      </Card>
    </PageContainer>
  );
}
