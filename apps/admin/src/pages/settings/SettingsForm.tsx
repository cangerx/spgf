import { SaveOutlined } from '@ant-design/icons';
import { Alert, App, Button, Form, Skeleton } from 'antd';
import { type ReactNode, useEffect, useState } from 'react';
import styles from './settings.css';

export function Panel({
  title,
  icon,
  children,
  action,
}: {
  title: string;
  icon: ReactNode;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <section className={styles.panel}>
      <div className={styles.heading}>
        <h2>
          {icon}
          {title}
        </h2>
        {action}
      </div>
      {children}
    </section>
  );
}

export function SettingsForm<T extends object>({
  title,
  description,
  submit,
  load,
  save,
  children,
}: {
  title: string;
  description: string;
  submit: string;
  load: () => Promise<{ data: T }>;
  save: (values: T) => Promise<unknown>;
  children: ReactNode;
}) {
  const { message } = App.useApp();
  const [initial, setInitial] = useState<T>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    let active = true;
    setFailed(false);
    load()
      .then(({ data }) => {
        if (active) setInitial(data);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [load, attempt]);
  async function onFinish(values: T) {
    setSaving(true);
    try {
      await save(values);
      message.success(`已保存${title}`);
    } catch {
      message.error('保存失败，请检查配置后重试');
    } finally {
      setSaving(false);
    }
  }
  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div>
          <h1>{title}</h1>
          <p>{description}</p>
        </div>
        <Button
          type="primary"
          htmlType="submit"
          form="settings-form"
          icon={<SaveOutlined />}
          disabled={!initial}
          loading={saving}
        >
          {submit}
        </Button>
      </header>
      {failed ? (
        <Alert
          type="error"
          showIcon
          title="设置加载失败"
          action={<Button onClick={() => setAttempt(attempt + 1)}>重试</Button>}
        />
      ) : initial ? (
        <Form<T>
          id="settings-form"
          className={styles.grid}
          layout="vertical"
          initialValues={initial}
          onFinish={onFinish}
          disabled={saving}
          scrollToFirstError
        >
          {children}
        </Form>
      ) : (
        <Skeleton active paragraph={{ rows: 8 }} />
      )}
    </div>
  );
}
