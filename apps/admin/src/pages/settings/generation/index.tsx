import { PageContainer } from '@ant-design/pro-components';
import { App, Button, Card, Form, InputNumber, Switch } from 'antd';
import { useEffect, useState } from 'react';
import {
  type GenerationRisk,
  getGenerationRisk,
  updateGenerationRisk,
} from '@/services/spgf';

const fields = [
  [
    'dailyLimit',
    '每人每日任务上限',
    100000,
    '北京时间零点重置。一次提交多张图计一次，待核对任务占用额度，失败退款后恢复额度。',
  ],
  [
    'concurrentLimit',
    '每人并发任务上限',
    1000,
    '统计正在提交和生成中的任务。待核对任务不占用并发名额。',
  ],
  [
    'maxVideoSeconds',
    '单个视频最长时长（秒）',
    86400,
    '启用后，提交视频必须指定生成时长。参考视频时长不计入上限。',
  ],
  [
    'submitTimeoutSeconds',
    '每个渠道的提交超时（秒）',
    3600,
    '从提交到接收完整响应，包括流式输出。超时后转入待核对，不会自动重提。',
  ],
] as const;

export default function GenerationSettingsPage() {
  const { message } = App.useApp();
  const [initial, setInitial] = useState<GenerationRisk>();
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    let active = true;
    getGenerationRisk()
      .then(({ data }) => {
        if (active) setInitial(data);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, []);

  const save = async (values: GenerationRisk) => {
    setSaving(true);
    try {
      await updateGenerationRisk(values);
      message.success('已保存生成策略，新提交的任务将使用此配置');
    } catch {
      message.error('保存失败，请检查配置后重试');
    } finally {
      setSaving(false);
    }
  };

  return (
    <PageContainer title="生成风控与渠道策略">
      <Card
        title="全站生成策略"
        style={{ maxWidth: 780 }}
        loading={!initial && !failed}
      >
        {failed && '无法加载生成策略，请刷新重试。'}
        {initial && (
          <Form<GenerationRisk>
            layout="vertical"
            initialValues={initial}
            onFinish={save}
            disabled={saving}
          >
            <p>所有数值填 0 表示关闭对应限制。保存后仅影响新请求。</p>
            {fields.map(([name, label, max, extra]) => (
              <Form.Item
                key={name}
                name={name}
                label={label}
                extra={extra}
                rules={[
                  {
                    required: true,
                    type: 'integer',
                    min: 0,
                    max,
                    message: `请输入 0 至 ${max} 的整数`,
                  },
                ]}
              >
                <InputNumber
                  min={0}
                  max={max}
                  precision={0}
                  style={{ width: 200 }}
                />
              </Form.Item>
            ))}
            <Form.Item
              name="failoverEnabled"
              label="启用渠道故障切换"
              valuePropName="checked"
              extra="遇到明确的 429 限流或连接未建立时，按优先级尝试协议相同的备用渠道。受理状态不明时停止切换。"
            >
              <Switch />
            </Form.Item>
            <Button type="primary" htmlType="submit" loading={saving}>
              保存策略
            </Button>
          </Form>
        )}
      </Card>
    </PageContainer>
  );
}
