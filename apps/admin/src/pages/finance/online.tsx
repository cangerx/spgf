import {
  PageContainer,
  ProTable,
  type ActionType,
  type ProColumns,
} from '@ant-design/pro-components';
import { App, Button, Tag } from 'antd';
import { request } from '@umijs/max';
import { useRef } from 'react';
import { API_BASE } from '@/services/ant-design-pro/api';

const base = `${API_BASE}/api/admin/payments`;
const money = (v: string) => `¥${Number(v).toFixed(2)}`;

export default function OnlineOrders() {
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
          <Tag>
            {(
              {
                pending: '待支付',
                paid: '已支付',
                closed: '已关闭',
              } as Record<string, string>
            )[r.status] || r.status}
          </Tag>
        ),
    },
  ];
  return (
    <PageContainer>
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
    </PageContainer>
  );
}
