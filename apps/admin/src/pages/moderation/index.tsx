import { PlusOutlined } from '@ant-design/icons';
import { useSearchParams } from '@umijs/max';
import styles from './keywords.css';
import {
  PageContainer,
  ProTable,
  type ActionType,
  type ProColumns,
} from '@ant-design/pro-components';
import {
  App,
  Button,
  Input,
  Modal,
  Popconfirm,
  Space,
  Switch,
  Tabs,
  Tag,
} from 'antd';
import { useEffect, useRef, useState } from 'react';
import { type Keyword, type Review, previewVideo, reviewApi } from './service';

const statuses = {
  pending: { text: '待复核', status: 'Processing' },
  approved: { text: '已通过', status: 'Success' },
  rejected: { text: '已驳回', status: 'Error' },
  blocked: { text: '提交拦截', status: 'Warning' },
};
function Preview({ row }: { row: Review }) {
  const [src, setSrc] = useState('');
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (row.kind !== 'video' || row.result?.length) return;
    let alive = true;
    let objectUrl = '';
    previewVideo(row.id)
      .then((blob) => {
        if (!alive) return;
        objectUrl = URL.createObjectURL(blob);
        setSrc(objectUrl);
      })
      .catch(() => setFailed(true));
    return () => {
      alive = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [row]);
  if (failed) return <p>预览失败，请检查上游文件是否仍然有效。</p>;
  if (!row.result?.length && row.kind !== 'video')
    return <p>没有可预览的结果</p>;
  return (
    <Space orientation="vertical" style={{ width: '100%' }}>
      {(row.result?.length ? row.result : [{ url: src }]).map((item, index) => {
        const url = item.b64_json
          ? `data:image/png;base64,${item.b64_json}`
          : item.url;
        if (!url) return <span key="loading">加载预览中…</span>;
        return row.kind === 'video' ? (
          <video
            key={url}
            aria-label="待审视频"
            controls
            muted
            src={url}
            style={{ maxHeight: 400, width: '100%' }}
            onError={() => setFailed(true)}
          />
        ) : (
          <img
            key={url}
            alt={`待审图片 ${index + 1}`}
            referrerPolicy="no-referrer"
            src={url}
            style={{ maxHeight: 400, maxWidth: '100%' }}
            onError={() => setFailed(true)}
          />
        );
      })}
    </Space>
  );
}

export default function Moderation() {
  const { message } = App.useApp();
  const queue = useRef<ActionType | undefined>(undefined);
  const keywords = useRef<ActionType | undefined>(undefined);
  const [params, setParams] = useSearchParams();
  const [adding, setAdding] = useState(false);
  const [word, setWord] = useState('');
  const [detail, setDetail] = useState<Review>();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [automatic, setAutomatic] = useState(false);
  const report = (err: any) =>
    message.error(err?.response?.data?.message || '操作失败，请刷新后重试');
  async function changeWord(path: string, method: string, data?: unknown) {
    const creating = method === 'POST';
    if (creating) {
      if (adding) return;
      if (!word.trim()) {
        message.warning('请输入敏感词');
        return;
      }
      setAdding(true);
    }
    try {
      await reviewApi(path, method, data);
      if (creating) {
        setWord('');
        message.success('敏感词已添加并启用');
      }
      await keywords.current?.reload(creating);
    } catch (e) {
      report(e);
    } finally {
      if (creating) setAdding(false);
    }
  }
  async function inspect(row: Review) {
    try {
      const data = await reviewApi<Review>(`queue/${row.id}`);
      setDetail(data);
      setReason('');
    } catch (e) {
      report(e);
    }
  }
  async function decide(status: 'approved' | 'rejected') {
    if (!detail || !reason.trim() || busy) return;
    setBusy(true);
    try {
      await reviewApi(`queue/${detail.id}/review`, 'POST', { status, reason });
      setDetail(undefined);
      message.success(status === 'approved' ? '已通过' : '已驳回');
    } catch (e) {
      report(e);
    } finally {
      setBusy(false);
      queue.current?.reload();
    }
  }
  const columns: ProColumns<Review>[] = [
    { title: '状态', dataIndex: 'status', valueEnum: statuses, width: 110 },
    {
      title: '类型',
      dataIndex: 'kind',
      valueEnum: { image: '图片', video: '视频', chat: '对话' },
      width: 90,
    },
    { title: '用户 ID', dataIndex: 'userId', width: 100 },
    {
      title: '模型',
      dataIndex: 'modelKey',
      search: false,
      width: 160,
      ellipsis: true,
    },
    { title: '任务编号', dataIndex: 'taskId', width: 190, ellipsis: true },
    {
      title: '模式',
      dataIndex: 'mode',
      search: false,
      valueEnum: { input: '提示词', pre: '先审后发', post: '先发后审' },
      width: 105,
    },
    {
      title: '原因 / 命中词',
      dataIndex: 'reason',
      search: false,
      render: (_, r) => r.reason || r.machine || '-',
      width: 180,
      ellipsis: true,
    },
    {
      title: '提交时间',
      dataIndex: 'createdAt',
      valueType: 'dateTime',
      search: false,
      width: 170,
    },
    {
      title: '操作',
      valueType: 'option',
      fixed: 'right',
      width: 85,
      render: (_, r) => (
        <Button type="link" size="small" onClick={() => inspect(r)}>
          {r.status === 'pending' ? '复核' : '详情'}
        </Button>
      ),
    },
  ];
  return (
    <PageContainer title="内容审核">
      <Tabs
        activeKey={params.get('tab') === 'keywords' ? 'keywords' : 'queue'}
        onChange={(tab) => setParams(tab === 'keywords' ? { tab } : {})}
        items={[
          {
            key: 'queue',
            label: '审核队列',
            children: (
              <ProTable<Review>
                rowKey="id"
                columns={columns}
                actionRef={queue}
                scroll={{ x: 'max-content' }}
                headerTitle={
                  <Tag color={automatic ? 'blue' : 'default'}>
                    {automatic ? '已配置自动审核' : '人工审核'}
                  </Tag>
                }
                search={{ labelWidth: 'auto', filterType: 'light' }}
                request={async (params) => {
                  const data = await reviewApi<{
                    rows: Review[];
                    total: number;
                    automatic: boolean;
                  }>('queue', 'GET', params);
                  setAutomatic(data.automatic);
                  return { data: data.rows, total: data.total, success: true };
                }}
              />
            ),
          },
          {
            key: 'keywords',
            label: '敏感词管理',
            children: (
              <div>
                <section className={styles.add}>
                  <div>
                    <h3>添加敏感词</h3>
                    <p>
                      每次添加一个词。启用后，包含该词的请求会在扣费前被拦截，不区分大小写和全半角。
                    </p>
                  </div>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      changeWord('keywords', 'POST', { word: word.trim() });
                    }}
                  >
                    <Input
                      aria-label="敏感词"
                      placeholder="输入敏感词"
                      value={word}
                      disabled={adding}
                      onChange={(e) => setWord(e.target.value)}
                    />
                    <Button
                      type="primary"
                      icon={<PlusOutlined />}
                      htmlType="submit"
                      loading={adding}
                    >
                      新增敏感词
                    </Button>
                  </form>
                </section>
                <ProTable<Keyword>
                  rowKey="id"
                  search={false}
                  actionRef={keywords}
                  headerTitle="敏感词列表"
                  scroll={{ x: 540 }}
                  request={async () => ({
                    data: await reviewApi<Keyword[]>('keywords'),
                    success: true,
                  })}
                  columns={[
                    { title: '敏感词', dataIndex: 'word', ellipsis: true },
                    {
                      title: '创建时间',
                      width: 184,
                      dataIndex: 'createdAt',
                      valueType: 'dateTime',
                    },
                    {
                      title: '启用',
                      width: 84,
                      render: (_, r) => (
                        <Switch
                          checked={r.enabled}
                          onChange={(enabled) =>
                            changeWord(`keywords/${r.id}`, 'PUT', { enabled })
                          }
                        />
                      ),
                    },
                    {
                      title: '操作',
                      width: 92,
                      valueType: 'option',
                      render: (_, r) => (
                        <Popconfirm
                          title="确定删除该敏感词？"
                          onConfirm={() =>
                            changeWord(`keywords/${r.id}`, 'DELETE')
                          }
                        >
                          <Button danger type="link">
                            删除
                          </Button>
                        </Popconfirm>
                      ),
                    },
                  ]}
                />
              </div>
            ),
          },
        ]}
      />
      <Modal
        title="审核详情"
        open={!!detail}
        onCancel={() => setDetail(undefined)}
        destroyOnHidden
        footer={
          detail?.status === 'pending'
            ? [
                <Button
                  key="reject"
                  danger
                  disabled={busy || !reason.trim()}
                  onClick={() => decide('rejected')}
                >
                  驳回
                </Button>,
                <Button
                  key="approve"
                  type="primary"
                  disabled={busy || !reason.trim()}
                  onClick={() => decide('approved')}
                >
                  通过
                </Button>,
              ]
            : null
        }
      >
        {detail && (
          <>
            <p>
              用户 {detail.userId} · {detail.modelKey}
            </p>
            <p style={{ overflowWrap: 'anywhere' }}>{detail.taskId}</p>
            {detail.taskId && <Preview key={detail.id} row={detail} />}
            {detail.machine && <p>机审意见　{detail.machine}</p>}
            {detail.reason && (
              <p>
                {detail.status === 'blocked' ? '命中词' : '处理原因'}　
                {detail.reason}
              </p>
            )}
            {detail.reviewedAt && (
              <p>
                {detail.reviewerId ? `管理员 ${detail.reviewerId}` : '自动审核'}{' '}
                · {new Date(detail.reviewedAt).toLocaleString()}
              </p>
            )}
            {detail.status === 'pending' && (
              <Input.TextArea
                rows={3}
                placeholder="请填写审核原因"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            )}
          </>
        )}
      </Modal>
    </PageContainer>
  );
}
