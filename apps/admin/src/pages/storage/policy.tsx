import { App, Button, Card, Checkbox, Col, Form, InputNumber, Row } from 'antd';
import { useEffect, useState } from 'react';
import {
  getUploadPolicy,
  type UploadPolicy,
  type UploadPolicyOptions,
  updateUploadPolicy,
} from '@/services/spgf';

const kinds = { image: '图片', video: '视频', audio: '音频' };

export default function PolicyPanel() {
  const { message } = App.useApp();
  const [form] = Form.useForm<UploadPolicy>();
  const [options, setOptions] = useState<UploadPolicyOptions>();
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    getUploadPolicy()
      .then(({ data }) => {
        if (active) setOptions(data);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, []);

  if (failed) return <Card>无法加载上传策略，请刷新重试。</Card>;
  if (!options) return <Card loading />;

  const save = async (values: UploadPolicy) => {
    setSaving(true);
    try {
      const { data } = await updateUploadPolicy(values);
      form.setFieldsValue(data);
      message.success('已保存，新上传的参考素材将使用此策略');
    } catch (error: any) {
      message.error(error?.response?.data?.message || '保存失败');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card title="参考素材上传策略">
      <Form
        form={form}
        layout="vertical"
        initialValues={options}
        onFinish={save}
      >
        <Form.Item
          name="extensions"
          label="允许的文件格式"
          rules={[{ required: true, message: '请至少选择一种格式' }]}
        >
          <Checkbox.Group style={{ display: 'block' }}>
            {Object.entries(kinds).map(([kind, label]) => (
              <div key={kind} style={{ marginBlock: 8 }}>
                <span style={{ marginRight: 16 }}>{label}</span>
                {Object.entries(options.formats).map(([ext, group]) =>
                  group === kind ? (
                    <Checkbox key={ext} value={ext}>
                      {ext.toUpperCase()}
                    </Checkbox>
                  ) : null,
                )}
              </div>
            ))}
          </Checkbox.Group>
        </Form.Item>
        <Row gutter={20} style={{ maxWidth: 780 }}>
          {(Object.keys(kinds) as Array<keyof typeof kinds>).map((kind) => (
            <Col key={kind} xs={24} sm={8}>
              <Form.Item
                name={['limits', kind]}
                label={`${kinds[kind]}单文件上限（MB）`}
                extra={`最多 ${options.maximumMB[kind]} MB`}
                rules={[
                  {
                    required: true,
                    type: 'integer',
                    min: 1,
                    max: options.maximumMB[kind],
                  },
                ]}
              >
                <InputNumber
                  min={1}
                  max={options.maximumMB[kind]}
                  precision={0}
                  style={{ width: '100%' }}
                />
              </Form.Item>
            </Col>
          ))}
        </Row>
        <Form.Item
          name="days"
          label="保留天数"
          extra="仅影响新上传的参考素材。系统每 30 分钟检查过期文件，清理失败的记录会保留。"
          rules={[{ required: true, type: 'integer', min: 1 }]}
        >
          <InputNumber min={1} precision={0} />
        </Form.Item>
        <Button type="primary" htmlType="submit" loading={saving}>
          保存策略
        </Button>
      </Form>
    </Card>
  );
}
