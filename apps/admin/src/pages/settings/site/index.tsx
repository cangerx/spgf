import {
  CustomerServiceOutlined,
  GlobalOutlined,
  NotificationOutlined,
  SafetyCertificateOutlined,
} from '@ant-design/icons';
import { Form, Input } from 'antd';
import { getSettings, updateSettings } from '@/services/spgf';
import { Panel, SettingsForm } from '../SettingsForm';
import styles from '../settings.css';

function AnnouncementPreview() {
  const text = Form.useWatch('announcement');
  return (
    <div className={styles.preview}>
      <strong>公告预览</strong>
      <div>{text?.trim() || '未填写公告，主站将不显示公告内容。'}</div>
    </div>
  );
}

export default function SiteSettingsPage() {
  return (
    <SettingsForm
      title="基础信息设置"
      description="管理主站展示信息、公告和联系方式。"
      submit="保存设置"
      load={getSettings}
      save={updateSettings}
    >
      <Panel title="站点信息" icon={<GlobalOutlined />}>
        <Form.Item
          name="siteName"
          label="站点名称"
          rules={[
            { required: true, whitespace: true, message: '请输入站点名称' },
          ]}
        >
          <Input placeholder="如：视频工坊" />
        </Form.Item>
        <Form.Item name="siteDescription" label="站点描述">
          <Input placeholder="一句话介绍" />
        </Form.Item>
        <Form.Item name="siteLogo" label="Logo URL">
          <Input type="url" placeholder="图片直链，留空用默认图标" />
        </Form.Item>
      </Panel>
      <Panel title="全站公告" icon={<NotificationOutlined />}>
        <Form.Item name="announcement" label="公告内容">
          <Input.TextArea
            rows={4}
            maxLength={200}
            showCount
            placeholder="输入需要通知用户的内容，留空可关闭公告"
          />
        </Form.Item>
        <AnnouncementPreview />
      </Panel>
      <Panel title="客服联系方式" icon={<CustomerServiceOutlined />}>
        <div className={styles.pair}>
          <Form.Item name="contactEmail" label="客服邮箱">
            <Input type="email" placeholder="如：support@example.com" />
          </Form.Item>
          <Form.Item name="contactWechat" label="客服微信 / QQ">
            <Input placeholder="可选" />
          </Form.Item>
        </div>
      </Panel>
      <Panel title="备案与版权" icon={<SafetyCertificateOutlined />}>
        <div className={styles.pair}>
          <Form.Item name="icp" label="ICP 备案号">
            <Input placeholder="如：粤ICP备xxxxxxxx号" />
          </Form.Item>
          <Form.Item name="copyright" label="版权信息">
            <Input placeholder="如：© 2027 视频工坊" />
          </Form.Item>
        </div>
      </Panel>
    </SettingsForm>
  );
}
