import {
  ModalForm,
  PageContainer,
  ProFormDigit,
  ProFormText,
  ProFormTextArea,
  ProTable,
  type ActionType,
  type ProColumns,
} from '@ant-design/pro-components';
import { App, Button, Tag } from 'antd';
import { useRef, useState } from 'react';
import { Link, request, useLocation } from '@umijs/max';
import { API_BASE } from '@/services/ant-design-pro/api';

import { money } from './money';
const base = `${API_BASE}/api/admin/finance`;
type Account = {
  id: string;
  username?: string;
  nickname?: string;
  balance: string;
  status: number;
};
type RecordRow = Account & {
  kind: string;
  user?: Account;
  userId: string;
  amount: string;
  balanceAfter: string;
  reversal?: { id: string };
  reversalOf?: string;
  receipt?: string;
};
const label = (u: Account) => `${u.nickname || u.username || '用户'} #${u.id}`;

const views = {
  '/finance/wallet': 'accounts',
  '/finance/orders': 'orders',
  '/finance/ledger': 'ledger',
  '/finance/usage': 'usage',
} as const;

export default function Finance() {
  const { pathname, search } = useLocation();
  const view = views[pathname as keyof typeof views];
  const filter =
    view === 'ledger' ? new URLSearchParams(search).get('userId') : null;
  return <Records key={pathname + search} view={view} filter={filter} />;
}

function Records({
  view,
  filter,
}: {
  view: (typeof views)[keyof typeof views];
  filter: string | null;
}) {
  const [selected, select] = useState<RecordRow>();
  const action = useRef<ActionType | undefined>(undefined);
  const { message } = App.useApp();
  const account = view === 'accounts';
  const orders = view === 'orders';
  const [review, setReview] = useState<{
    id: string;
    state: string;
    reserved: string;
    quote: { priceType: string; inputTokens?: number; outputTokens?: number };
  }>();
  const columns: ProColumns<RecordRow>[] =
    view === 'usage'
      ? [
          {
            title: '任务号',
            dataIndex: 'taskId',
            width: 175,
            ellipsis: true,
            copyable: true,
            renderText: (_, r) => r.id,
          },
          { title: '用户 ID', dataIndex: 'userId' },
          { title: '模型', dataIndex: 'modelKey' },
          {
            title: '计费状态',
            dataIndex: 'billingState',
            valueEnum: {
              held: '预占中',
              settled: '已结算',
              released: '已返还',
              review: '待复核',
            },
          },
          {
            title: '计费用量',
            search: false,
            render: (_, { quote: q }: any) =>
              q.priceType === 'per_token'
                ? q.inputTokens != null
                  ? `输入 ${q.inputTokens} · 输出 ${q.outputTokens} Token`
                  : '暂无 Token 用量'
                : q.referenceSeconds != null
                  ? `生成 ${q.generatedSeconds} 秒 + 参考 ${q.referenceSeconds} 秒 = ${q.units} 秒`
                  : '—',
          },
          {
            title: '单价 × 用量 × 折扣',
            search: false,
            render: (_, r: any) =>
              r.quote.priceType === 'per_token'
                ? `每百万 Token 输入 ¥${r.quote.price} · 输出 ¥${r.quote.outputPrice} × 折扣 ${r.quote.discount}`
                : `${
                    r.quote.priceSource === 'reference_video' ? '参考价 ' : ''
                  }${money(r.quote.price)} × ${r.quote.units}${
                    (
                      {
                        per_run: '次',
                        per_image: '张',
                        per_second: '秒',
                      } as Record<string, string>
                    )[r.quote.priceType]
                  } × ${r.quote.discount}`,
          },
          {
            title: '预占',
            dataIndex: 'reserved',
            search: false,
            renderText: money,
          },
          {
            title: '实扣',
            dataIndex: 'charged',
            search: false,
            renderText: (v) => (v == null ? '—' : money(v)),
          },
          {
            title: '渠道',
            search: false,
            render: (_, r: any) => r.quote.channelName ?? r.channelId ?? '—',
          },
          {
            title: '预估成本',
            dataIndex: 'estimatedCost',
            search: false,
            renderText: (v) => (v == null ? '—' : money(v)),
          },
          {
            title: '预估毛利',
            dataIndex: 'gross',
            search: false,
            renderText: (v) => (v == null ? '—' : money(v)),
          },
          {
            title: '上游任务号',
            dataIndex: 'upstreamId',
            width: 150,
            ellipsis: true,
            copyable: true,
            search: false,
          },
          { title: '异常原因', dataIndex: 'error', search: false },
          {
            title: '提交时间',
            dataIndex: 'createdAt',
            valueType: 'dateTime',
            search: false,
          },
          {
            title: '复核',
            valueType: 'option',
            fixed: 'right',
            render: (_, r: any) =>
              r.billingState === 'review'
                ? ['settled', 'released'].map((state) => (
                    <Button
                      type="link"
                      key={state}
                      onClick={() => setReview({ ...r, state })}
                    >
                      {state === 'settled' ? '结算' : '返还'}
                    </Button>
                  ))
                : '—',
          },
        ]
      : account
        ? [
            {
              title: '用户',
              dataIndex: 'keyword',
              fieldProps: { placeholder: 'ID / 昵称 / 账号' },
              render: (_, r) => label(r),
            },
            {
              title: '账户余额',
              dataIndex: 'balance',
              search: false,
              render: (_, r) => money(r.balance),
            },
            {
              title: '状态',
              search: false,
              render: (_, r) =>
                r.status === 1 ? (
                  <Tag color="success">正常</Tag>
                ) : (
                  <Tag>封禁</Tag>
                ),
            },
            {
              title: '操作',
              valueType: 'option',
              fixed: 'right',
              width: 160,
              render: (_, r) => [
                <Button
                  key="add"
                  size="small"
                  type="link"
                  disabled={r.status !== 1}
                  onClick={() => select(r)}
                >
                  手动充值
                </Button>,
                <Link key="list" to={`/finance/ledger?userId=${r.id}`}>
                  流水
                </Link>,
              ],
            },
          ]
        : [
            {
              title: '用户 ID',
              dataIndex: 'userId',
              initialValue: filter || undefined,
              render: (_, r) => label(r.user!),
            },
            {
              title: orders ? '状态' : '类型',
              search: false,
              render: (_, r) =>
                orders ? (
                  r.reversal ? (
                    <Tag>已冲正</Tag>
                  ) : (
                    <Tag color="green">已入账</Tag>
                  )
                ) : (
                  (
                    {
                      manual: '手动充值',
                      epay: '在线充值',
                      epay_bonus: '充值赠送',
                      reverse: '冲正',
                      hold: '任务预占',
                      settle: '结算差额',
                      release: '预占返还',
                    } as Record<string, string>
                  )[r.kind]
                ),
            },
            {
              title: '任务号',
              dataIndex: 'taskId',
              hideInTable: orders,
              search: orders ? false : undefined,
              width: 170,
              ellipsis: true,
              copyable: true,
            },
            {
              title: '金额',
              dataIndex: 'amount',
              search: false,
              render: (_, r) => money(r.amount),
            },
            {
              title: '变动后余额',
              search: false,
              render: (_, r) => money(r.balanceAfter),
            },
            {
              title: '凭证号',
              dataIndex: 'receipt',
              search: !orders ? false : undefined,
            },
            {
              title: '单号',
              dataIndex: 'id',
              search: false,
              copyable: true,
              ellipsis: true,
              width: 150,
            },
            {
              title: '关联单号',
              search: false,
              width: 150,
              ellipsis: true,
              render: (_, r) => r.reversalOf || r.reversal?.id || '-',
            },
            {
              title: '备注',
              dataIndex: 'remark',
              search: false,
              ellipsis: true,
              width: 180,
            },
            { title: '操作人 ID', dataIndex: 'adminId', search: false },
            {
              title: '时间',
              dataIndex: 'createdAt',
              valueType: 'dateTime',
              search: false,
            },
            {
              title: '操作',
              valueType: 'option',
              hideInTable: !orders,
              fixed: 'right',
              width: 80,
              render: (_, r) =>
                !r.reversal && (
                  <Button
                    type="link"
                    danger
                    size="small"
                    onClick={() => select(r)}
                  >
                    冲正
                  </Button>
                ),
            },
          ];
  return (
    <PageContainer>
      <ProTable<RecordRow>
        rowKey="id"
        actionRef={action}
        columns={columns}
        size="middle"
        scroll={{ x: 'max-content' }}
        search={{ filterType: 'light' }}
        pagination={{ defaultPageSize: 20 }}
        request={async (params) => {
          const { data } = await request(`${base}/${view}`, { params });
          return { data: data.rows, total: data.total, success: true };
        }}
      />
      {review && (
        <ModalForm
          open
          width="min(460px,94vw)"
          title={`${
            review.state === 'settled' ? '确认结算' : '返还预占'
          } · ${money(review.reserved)}`}
          onOpenChange={(v) => {
            if (!v) setReview(undefined);
          }}
          onFinish={async (values) => {
            try {
              await request(`${base}/review`, {
                method: 'POST',
                data: {
                  id: review.id,
                  state: review.state,
                  reason: values.reason,
                  inputTokens: values.inputTokens,
                  outputTokens: values.outputTokens,
                },
                skipErrorHandler: true,
              });
              message.success('已复核');
              action.current?.reload();
              return true;
            } catch (e: any) {
              message.error(e.response?.data?.message || '请核对任务状态');
              return false;
            }
          }}
        >
          <p style={{ overflowWrap: 'anywhere' }}>{review.id}</p>
          {review.state === 'settled' &&
            review.quote.priceType === 'per_token' && (
              <>
                <p>请按上游账单填写实际用量，按任务提交时的价格和折扣结算。</p>
                <ProFormDigit
                  name="inputTokens"
                  label="输入 Token"
                  min={0}
                  max={1000000000}
                  initialValue={review.quote.inputTokens}
                  fieldProps={{ precision: 0 }}
                  rules={[{ required: true }]}
                />
                <ProFormDigit
                  name="outputTokens"
                  label="输出 Token"
                  min={0}
                  max={1000000000}
                  initialValue={review.quote.outputTokens}
                  fieldProps={{ precision: 0 }}
                  rules={[{ required: true }]}
                />
              </>
            )}
          <ProFormTextArea
            name="reason"
            label="上游核对结果"
            rules={[{ required: true, min: 2, max: 200, whitespace: true }]}
          />
        </ModalForm>
      )}
      {selected && (
        <ModalForm
          open
          width="min(460px, 94vw)"
          onOpenChange={(open) => {
            if (!open) select(undefined);
          }}
          title={`${account ? '手动充值' : '冲正'} · ${label(
            selected.user ?? selected,
          )}`}
          modalProps={{
            okText: account ? '确认入账' : '确认冲正',
            destroyOnHidden: true,
          }}
          onFinish={async (values) => {
            try {
              await request(`${base}/entries`, {
                method: 'POST',
                skipErrorHandler: true,
                data: account
                  ? { ...values, userId: selected.id }
                  : {
                      userId: selected.userId,
                      reversalOf: selected.id,
                      remark: values.remark,
                    },
              });
              message.success(account ? '已入账' : '已冲正');
              action.current?.reload();
              return true;
            } catch (e: any) {
              message.error(e.response?.data?.message || '请核对流水后再操作');
              return false;
            }
          }}
        >
          {account ? (
            <>
              <ProFormText
                name="amount"
                label="充值金额（元）"
                rules={[
                  {
                    required: true,
                    pattern:
                      /^(?!0(?:\.0{1,2})?$)(0|[1-9]\d{0,6})(\.\d{1,2})?$/,
                    message: '请输入正金额，最多两位小数',
                  },
                ]}
              />
              <ProFormText
                name="receipt"
                label="线下收款凭证号"
                rules={[
                  {
                    required: true,
                    pattern: /^[\w.-]{4,64}$/,
                    message: '请输入 4–64 位凭证号',
                  },
                ]}
              />
            </>
          ) : (
            <p>
              凭证 {selected.receipt} · 扣回 {money(selected.amount)}
              ，不发起原路退款。
            </p>
          )}
          <ProFormTextArea
            name="remark"
            label={account ? '备注' : '冲正原因'}
            rules={[{ required: true, whitespace: true, max: 200 }]}
          />
        </ModalForm>
      )}
    </PageContainer>
  );
}
