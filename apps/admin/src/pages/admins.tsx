import {
  ModalForm,
  PageContainer,
  ProFormText,
  ProFormSelect,
  ProTable,
  type ActionType,
  type ProColumns,
} from '@ant-design/pro-components';
import { request, useModel } from '@umijs/max';
import { App, Button, Tabs, Tag } from 'antd';
import { useRef, useState } from 'react';
import { API_BASE } from '@/services/ant-design-pro/api';
const base = API_BASE + '/api/admin/admins';
const roles = {
  operator: '运营',
  support: '客服',
  finance: '财务',
  superadmin: '超级管理员',
};
type Account = {
  id: string;
  username: string;
  displayName: string;
  status: number;
  role: keyof typeof roles;
};
export default function Admins() {
  const { initialState } = useModel('@@initialState');
  const ref = useRef<ActionType | undefined>(undefined);
  const { message } = App.useApp();
  const [tab, setTab] = useState('accounts');
  const [edit, setEdit] = useState<{ row?: Account; reset?: boolean }>();
  const logs = tab === 'logins';
  const columns: ProColumns<Account>[] = [
    { title: '账号', dataIndex: 'username' },
    ...((logs
      ? [
          {
            title: '结果',
            dataIndex: 'success',
            valueEnum: {
              true: { text: '成功', status: 'Success' },
              false: { text: '失败', status: 'Error' },
            },
          },
          { title: 'IP', dataIndex: 'ip', search: false },
          {
            title: '浏览器 / 设备',
            dataIndex: 'agent',
            width: 270,
            ellipsis: true,
            search: false,
          },
          {
            title: '登录时间',
            dataIndex: 'createdAt',
            valueType: 'dateTime',
            search: false,
          },
        ]
      : [
          { title: '姓名', dataIndex: 'displayName', search: false },
          { title: '角色', dataIndex: 'role', valueEnum: roles },
          {
            title: '状态',
            dataIndex: 'status',
            valueEnum: {
              1: { text: '启用', status: 'Success' },
              0: { text: '禁用', status: 'Default' },
            },
          },
          {
            title: '最近登录',
            dataIndex: 'lastLoginAt',
            valueType: 'dateTime',
            search: false,
          },
          {
            title: '操作',
            valueType: 'option',
            fixed: 'right',
            render: (_: unknown, row: Account) =>
              row.id === String(initialState?.currentUser?.userid) ? (
                <Tag>当前账号</Tag>
              ) : (
                [
                  <Button
                    key="edit"
                    type="link"
                    onClick={() => setEdit({ row })}
                  >
                    编辑
                  </Button>,
                  <Button
                    key="reset"
                    type="link"
                    onClick={() => setEdit({ row, reset: true })}
                  >
                    重置密码
                  </Button>,
                ]
              ),
          },
        ]) as ProColumns<Account>[]),
  ];
  return (
    <PageContainer title="管理员管理">
      <Tabs
        activeKey={tab}
        onChange={setTab}
        items={[
          { key: 'accounts', label: '管理员账号' },
          { key: 'logins', label: '登录记录' },
        ]}
      />
      <ProTable<Account>
        key={tab}
        actionRef={ref}
        rowKey="id"
        columns={columns}
        search={{ filterType: 'light' }}
        size="middle"
        scroll={{ x: 'max-content' }}
        pagination={{ defaultPageSize: 20 }}
        request={async (params) => {
          const { data } = await request(base + (logs ? '/logins' : ''), {
            params,
          });
          return { data: data.rows, total: data.total, success: true };
        }}
        toolBarRender={() =>
          logs
            ? []
            : [
                <Button key="create" type="primary" onClick={() => setEdit({})}>
                  新增管理员
                </Button>,
              ]
        }
      />
      {edit && (
        <ModalForm
          open
          width="min(460px,94vw)"
          title={
            edit.reset
              ? `重置密码 · ${edit.row?.username}`
              : edit.row
              ? '编辑管理员'
              : '新增管理员'
          }
          initialValues={edit.row ?? { role: 'support', status: 1 }}
          onOpenChange={(open) => {
            if (!open) setEdit(undefined);
          }}
          onFinish={async (values) => {
            try {
              await request(base, {
                method: 'POST',
                skipErrorHandler: true,
                data: edit.reset
                  ? { id: edit.row?.id, password: values.password }
                  : { ...values, id: edit.row?.id },
              });
              message.success('已保存');
              ref.current?.reload();
              return true;
            } catch (e: any) {
              message.error(e.response?.data?.message || '保存失败');
              return false;
            }
          }}
        >
          {!edit.reset && (
            <>
              <ProFormText
                name="username"
                label="账号"
                disabled={!!edit.row}
                rules={
                  edit.row
                    ? []
                    : [
                        {
                          required: true,
                          pattern: /^[a-zA-Z][\w.-]{2,31}$/,
                          message:
                            '字母开头，3 至 32 位，可含数字、点、横线、下划线',
                        },
                      ]
                }
              />
              <ProFormText
                name="displayName"
                label="姓名"
                fieldProps={{ maxLength: 40 }}
              />
              <ProFormSelect
                name="role"
                label="角色"
                valueEnum={roles}
                rules={[{ required: true }]}
              />
              <ProFormSelect
                name="status"
                label="状态"
                options={[
                  { value: 1, label: '启用' },
                  { value: 0, label: '禁用' },
                ]}
                rules={[{ required: true }]}
              />
            </>
          )}
          {(!edit.row || edit.reset) && (
            <ProFormText.Password
              name="password"
              label={edit.reset ? '新密码' : '初始密码'}
              fieldProps={{ autoComplete: 'new-password' }}
              rules={[
                { required: true, min: 12, message: '密码至少 12 个字符' },
              ]}
              extra={edit.reset ? '重置后，该账号需重新登录。' : undefined}
            />
          )}
        </ModalForm>
      )}
    </PageContainer>
  );
}
