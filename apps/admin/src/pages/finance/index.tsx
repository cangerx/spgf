import { ModalForm, PageContainer, ProFormText, ProFormTextArea, ProTable, type ActionType, type ProColumns } from '@ant-design/pro-components';
import { App, Button, Tabs, Tag } from 'antd';
import { useRef, useState } from 'react';
import { request } from '@umijs/max';
import { API_BASE } from '@/services/ant-design-pro/api';

const base = `${API_BASE}/api/admin/finance`;
const money = (v: string) => `¥${Number(v).toFixed(4)}`;
type Account = { id: string; username?: string; nickname?: string; balance: string; status: number };
type RecordRow = Account & { user?: Account; userId: string; amount: string; balanceAfter: string; reversal?: {id:string}; reversalOf?: string; receipt?: string };
const label = (u: Account) => `${u.nickname || u.username || '用户'} #${u.id}`;

export default function Finance() {
  const [view, setView] = useState('accounts');
  const [selected, select] = useState<RecordRow>();
  const [filter, setFilter] = useState('');
  const action = useRef<ActionType | undefined>(undefined);
  const { message } = App.useApp();
  const account = view === 'accounts';
  const orders = view === 'orders';
  const columns: ProColumns<RecordRow>[] = account ? [
    { title: '用户', dataIndex: 'keyword', fieldProps: { placeholder: 'ID / 昵称 / 账号' }, render: (_, r) => label(r) },
    { title: '账户余额', dataIndex: 'balance', search: false, render: (_, r) => money(r.balance) },
    { title: '状态', search: false, render: (_, r) => r.status === 1 ? <Tag color="success">正常</Tag> : <Tag>封禁</Tag> },
    { title: '操作', valueType: 'option', fixed: 'right', width: 160, render: (_, r) => [
      <Button key="add" size="small" type="link" disabled={r.status !== 1} onClick={() => select(r)}>手动充值</Button>,
      <Button key="list" size="small" type="link" onClick={() => { setFilter(r.id); setView('ledger'); }}>流水</Button>,
    ] },
  ] : [
    { title: '用户 ID', dataIndex: 'userId', initialValue: filter || undefined, render: (_, r) => label(r.user!) },
    { title: orders ? '状态' : '类型', search: false, render: (_, r) => orders ? (r.reversal ? <Tag>已冲正</Tag> : <Tag color="green">已入账</Tag>) : (r.reversalOf ? '冲正' : '手动充值') },
    { title: '金额', dataIndex: 'amount', search: false, render: (_, r) => money(r.amount) },
    { title: '变动后余额', search: false, render: (_, r) => money(r.balanceAfter) },
    { title: '凭证号', dataIndex: 'receipt', search: !orders ? false : undefined },
    { title: '单号', dataIndex: 'id', search: false, copyable: true, ellipsis: true, width: 150 },
    { title: '关联单号', search: false, width: 150, ellipsis: true, render: (_, r) => r.reversalOf || r.reversal?.id || '-' },
    { title: '备注', dataIndex: 'remark', search: false, ellipsis: true, width: 180 },
    { title: '操作人 ID', dataIndex: 'adminId', search: false },
    { title: '时间', dataIndex: 'createdAt', valueType: 'dateTime', search: false },
    { title: '操作', valueType: 'option', hideInTable: !orders, fixed: 'right', width: 80, render: (_, r) => !r.reversal && <Button type="link" danger size="small" onClick={() => select(r)}>冲正</Button> },
  ];
  return <PageContainer title="账户与流水">
    <Tabs activeKey={view} onChange={key => { setFilter(''); setView(key); }} items={[
      { key: 'accounts', label: '用户余额' }, { key: 'orders', label: '充值订单' }, { key: 'ledger', label: '账户流水' },
    ]} />
    <ProTable<RecordRow> key={view} rowKey="id" actionRef={action} columns={columns} size="middle" scroll={{ x: 'max-content' }}
      search={{ filterType: 'light' }} pagination={{ defaultPageSize: 20 }}
      request={async params => {
        const { data } = await request(`${base}/${view}`, { params });
        return { data: data.rows, total: data.total, success: true };
      }} />
    {selected && <ModalForm open width="min(460px, 94vw)" onOpenChange={open => { if (!open) select(undefined); }}
      title={`${account ? '手动充值' : '冲正'} · ${label(selected.user ?? selected)}`}
      modalProps={{ okText: account ? '确认入账' : '确认冲正', destroyOnHidden: true }}
      onFinish={async values => {
        try {
          await request(`${base}/entries`, { method: 'POST', skipErrorHandler: true, data: account ? { ...values, userId: selected.id } : { userId: selected.userId, reversalOf: selected.id, remark: values.remark } });
          message.success(account ? '已入账' : '已冲正');
          action.current?.reload();
          return true;
        } catch (e: any) {
          message.error(e.response?.data?.message || '请核对流水后再操作');
          return false;
        }
      }}>
      {account ? <>
        <ProFormText name="amount" label="充值金额（元）" rules={[{ required: true, pattern: /^(?!0(?:\.0{1,2})?$)(0|[1-9]\d{0,6})(\.\d{1,2})?$/, message: '请输入正金额，最多两位小数' }]} />
        <ProFormText name="receipt" label="线下收款凭证号" rules={[{ required: true, pattern: /^[\w.-]{4,64}$/, message: '请输入 4–64 位凭证号' }]} />
      </> : <p>凭证 {selected.receipt} · 扣回 {money(selected.amount)}，不发起原路退款。</p>}
      <ProFormTextArea name="remark" label={account ? '备注' : '冲正原因'} rules={[{ required: true, whitespace: true, max: 200 }]} />
    </ModalForm>}
  </PageContainer>;
}
