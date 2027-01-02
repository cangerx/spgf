import ImportModels from './import-models';
import { PictureOutlined, PlusOutlined } from '@ant-design/icons';
import {
  ModalForm,
  PageContainer,
  ProFormDigit,
  ProFormList,
  ProFormSelect,
  ProFormSwitch,
  ProFormDependency,
  ProFormText,
  ProFormTextArea,
  ProTable,
  type ActionType,
  type ProColumns,
} from '@ant-design/pro-components';
import { App, Button, Col, Form, Image, Popconfirm, Row, Space, Switch, Tag } from 'antd';
import { useEffect, useRef, useState } from 'react';
import {
  createModel,
  deleteModel,
  listAllChannels,
  listMemberTiers,
  listModels,
  setModelHot,
  updateModel,
} from '@/services/spgf';

const TYPE_LABEL: Record<string, { text: string; color: string }> = {
  video: { text: '视频', color: 'volcano' },
  image: { text: '图片', color: 'geekblue' },
  audio: { text: '音频', color: 'cyan' },
  llm: { text: '文本', color: 'gold' },
};

const PRICE_TYPE: Record<string, string> = {
  per_run: '按次',
  per_second: '按秒',
  per_image: '按张',
};

const PROTOCOLS = [
  { value: 'openai-video-json', label: 'OpenAI Videos JSON' },
  { value: 'openai-video', label: 'OpenAI Videos' },
  { value: 'openai-multimodal-video', label: 'Videos 扩展协议' },
  { value: 'grok2api', label: 'Grok2API' },
  { value: 'custom', label: '自定义脚本' },
];

const toFormParams = (params: any) => ({
  durations: (params?.durations || []).join(','),
  resolutions: (params?.resolutions || []).join(','),
  ratios: (params?.ratios || []).join(','),
});

const fromFormParams = (v: any) => ({
  durations: String(v?.durations || '')
    .split(/[,，]/)
    .map((s) => s.trim())
    .filter(Boolean)
    .map(Number),
  resolutions: String(v?.resolutions || '')
    .split(/[,，]/)
    .map((s) => s.trim())
    .filter(Boolean),
  ratios: String(v?.ratios || '')
    .split(/[,，]/)
    .map((s) => s.trim())
    .filter(Boolean),
});

import { useAccess } from '@umijs/max';
export default function ModelPage() {
  const {isSuper} = useAccess();
  const actionRef = useRef<ActionType | undefined>(undefined);
  const { message } = App.useApp();
  const [form] = Form.useForm();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<any>(null);
  const [tiers, setTiers] = useState<Array<{ newApiGroup: string; name: string; enabled: boolean }>>([]);
  const [channels, setChannels] = useState<any[]>([]);

  useEffect(() => {
    listMemberTiers().then((res) => setTiers(res?.data || []));
    listAllChannels().then((res) => setChannels(res?.data || []));
  }, []);

  const groupOptions = [
    { value: 'all', label: '公开（含游客）' },
    ...tiers.map((tier) => ({
      value: tier.newApiGroup,
      label: tier.enabled ? tier.name : `${tier.name}（停用）`,
      disabled: !tier.enabled,
    })),
  ];
  const channelOptions = channels.map((c) => ({
    value: c.id,
    label: `${c.name}（${c.type}${c.status === 1 ? '' : '，已停用'}）`,
  }));

  const openEdit = (r: any) => {
    setEditing(r);
    form.setFieldsValue({
      modelKey: r.modelKey,
      displayName: r.displayName,
      type: r.type,
      coverUrl: r.coverUrl,
      description: r.description,
      tags: r.tags || [],
      visibleGroups: r.visibleGroups,
      reviewMode: r.reviewMode,
      priceType: r.priceType,
      billReferenceVideo: r.billReferenceVideo ?? true,
      price: r.price,
      referenceVideoPrice: r.referenceVideoPrice ?? null,
      status: r.status,
      isHot: r.isHot,
      hotSort: r.hotSort,
      hotBadge: r.hotBadge,
      ...toFormParams(r.params),
      channels: (r.channels || []).map((c: any) => ({
        channelId: c.channelId,
        unitCost: c.unitCost,
        referenceCost: c.referenceCost,
        priority: c.priority,
        protocolScript: c.protocolScript,
        enabled: c.enabled,
      })),
    });
    setOpen(true);
  };

  const openCreate = () => {
    setEditing(null);
    form.resetFields();
    form.setFieldsValue({
      type: 'video',
      priceType: 'per_second',
      visibleGroups: ['all'],
      reviewMode: 'post',
      billReferenceVideo: true,
      price: 0,
      referenceVideoPrice: null,
      status: 1,
      isHot: false,
      hotSort: 0,
      channels: [{ priority: 1, protocolScript: 'openai-video-json', enabled: true }],
    });
    setOpen(true);
  };

  const columns: ProColumns<any>[] = [
    {
      title: '封面',
      dataIndex: 'coverUrl',
      width: 70,
      search: false,
      render: (_, r) =>
        r.coverUrl ? (
          <Image src={r.coverUrl} width={44} height={44} style={{ objectFit: 'cover', borderRadius: 6 }} />
        ) : (
          <div
            style={{
              width: 44,
              height: 44,
              background: '#f5f5f5',
              borderRadius: 6,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: '#bfbfbf',
              fontSize: 18,
            }}
          >
            <PictureOutlined />
          </div>
        ),
    },
    {
      title: '模型',
      dataIndex: 'displayName',
      width: 200,
      render: (_, r) => (
        <Space direction="vertical" size={0}>
          <span style={{ fontWeight: 600 }}>{r.displayName}</span>
          <span style={{ color: '#999', fontSize: 12 }}>{r.modelKey}</span>
        </Space>
      ),
    },
    {
      title: '类型',
      dataIndex: 'type',
      width: 80,
      search: false,
      render: (_, r) => {
        const t = TYPE_LABEL[r.type] || { text: r.type, color: 'default' };
        return <Tag color={t.color}>{t.text}</Tag>;
      },
    },
    {
      title: '标签',
      dataIndex: 'tags',
      width: 160,
      search: false,
      render: (_, r) => (r.tags || []).map((t: string) => <Tag key={t}>{t}</Tag>),
    },
    {
      title: '价格',
      dataIndex: 'price',
      width: 120,
      search: false,
      render: (_, r) => (
        <span>
          ¥{r.price} <span style={{ color: '#999', fontSize: 12 }}>/{PRICE_TYPE[r.priceType]?.slice(1) || '次'}</span>
        </span>
      ),
    },
    {
      title: '可见范围',
      dataIndex: 'visibleGroups',
      width: 150,
      search: false,
      render: (_, r) => r.visibleGroups.map((code: string) =>
        groupOptions.find((item) => item.value === code)?.label ?? code,
      ).join('、') || '无',
    },
    {
      title: '渠道绑定',
      dataIndex: 'channels',
      width: 220,
      search: false,
      render: (_, r) =>
        (r.channels || []).length ? (
          <Space size={[4, 4]} wrap>
            {r.channels.map((c: any) => (
              <Tag key={c.id} color={c.priority === 1 ? 'blue' : 'default'}>
                {c.priority === 1 ? '主' : `备${c.priority - 1}`} · {c.channelName}
                {c.enabled === false ? '（停）' : ''}
              </Tag>
            ))}
          </Space>
        ) : (
          <Tag color="warning">未绑定渠道</Tag>
        ),
    },
    {
      title: '热门位',
      dataIndex: 'isHot',
      width: 150,
      search: false,
      render: (_, r) => (
        <Space size={6}>
          <Switch
            size="small"
            checked={r.isHot}
            onChange={async (v) => {
              await setModelHot(r.id, { isHot: v });
              message.success(v ? '已加入热门' : '已移出热门');
              actionRef.current?.reload();
            }}
          />
          {r.isHot && (
            <Tag color="magenta">
              {r.hotBadge || '热门'} · {r.hotSort}
            </Tag>
          )}
        </Space>
      ),
    },
    {
      title: '状态',
      dataIndex: 'status',
      width: 80,
      search: false,
      render: (_, r) => (r.status === 1 ? <Tag color="success">上架</Tag> : <Tag>下架</Tag>),
    },
    {
      title: '操作',
      valueType: 'option',
      width: 120,
      render: (_, r) => [
        <Button key="edit" type="link" size="small" onClick={() => openEdit(r)}>
          编辑
        </Button>,
        isSuper && <Popconfirm
          key="del"
          title="确定删除该模型？"
          onConfirm={async () => {
            try {
              const res = await deleteModel(r.id);
              if (res?.code === 0) message.success('已删除');
              actionRef.current?.reload();
            } catch (e: any) {
              message.error(e?.response?.data?.message || '删除失败');
            }
          }}
        >
          <Button type="link" size="small" danger>
            删除
          </Button>
        </Popconfirm>,
      ],
    },
  ];

  return (
    <PageContainer title="模型管理">
      <ProTable<any>
        headerTitle={false}
        actionRef={actionRef}
        rowKey="id"
        size="middle"
        scroll={{ x: 'max-content' }}
        columns={columns}
        request={async (params) => {
          const res = await listModels({
            current: params.current,
            pageSize: params.pageSize,
            keyword: params.displayName || params.modelKey || '',
            type: params.type || '',
          });
          return { data: res?.data?.rows || [], total: res?.data?.total || 0, success: true };
        }}
        search={{ labelWidth: 'auto', filterType: 'light' }}
        options={{ reload: true, density: false, setting: true }}
        toolBarRender={() => [
          <ImportModels key="import" channels={channels} onImported={() => actionRef.current?.reload()} />,
          <Button key="add" type="primary" icon={<PlusOutlined />} onClick={openCreate}>
            新建模型
          </Button>,
        ]}
        pagination={{ defaultPageSize: 10, showSizeChanger: true }}
        locale={{ emptyText: '暂无模型' }}
      />
      <ModalForm
        title={editing ? '编辑模型' : '新建模型'}
        form={form}
        width="min(680px, 94vw)"
        open={open}
        onOpenChange={setOpen}
        modalProps={{ destroyOnClose: true }}
        onFinish={async (values: any) => {
          const { durations, resolutions, ratios, ...rest } = values;
          const data = {
            ...rest,
            ...(rest.type === 'video' && rest.priceType === 'per_second' && rest.billReferenceVideo
              ? { referenceVideoPrice: rest.referenceVideoPrice ?? null } : {}),
            params: fromFormParams({ durations, resolutions, ratios }),
            channels: (rest.channels || []).map((c: any, i: number) => ({
              channelId: c.channelId,
              unitCost: c.unitCost ?? null,
              referenceCost: c.referenceCost ?? null,
              priority: Number(c.priority ?? i + 1),
              protocolScript: c.protocolScript,
              enabled: c.enabled !== false,
            })),
          };
          try {
            const res = editing ? await updateModel(editing.id, data) : await createModel(data);
            if (res?.code === 0) {
              message.success('已保存');
              actionRef.current?.reload();
              return true;
            }
            return false;
          } catch (e: any) {
            message.error(e?.response?.data?.message || '保存失败');
            return false;
          }
        }}
      >
        <Row gutter={12}>
          <Col xs={24} sm={12}>
            <ProFormText name="modelKey" label="模型 ID" rules={[{ required: true }]} placeholder="如 Muse2-720p" />
          </Col>
          <Col xs={24} sm={12}>
            <ProFormText name="displayName" label="显示名" rules={[{ required: true }]} placeholder="主站展示名称" />
          </Col>
        </Row>
        <Row gutter={12}>
          <Col xs={24} sm={12}>
            <ProFormSelect
              name="type"
              label="类型"
              options={Object.entries(TYPE_LABEL).map(([value, v]) => ({ value, label: v.text }))}
              rules={[{ required: true }]}
            />
          </Col>
          <Col xs={24} sm={12}>
            <ProFormSelect name="tags" label="标签" mode="tags" placeholder="回车添加" />
          </Col>
        </Row>
        <ProFormSelect
          name="visibleGroups"
          label="可见范围"
          mode="multiple"
          options={groupOptions}
          extra="公开模型可供游客浏览。限定等级时，仅所选等级的登录用户可见并使用。"
          rules={[
            { required: true, message: '请选择可见范围' },
            { validator: (_, codes: string[] = []) =>
              codes.includes('all') && codes.length > 1
                ? Promise.reject(new Error('公开与指定等级不能同时选择'))
                : Promise.resolve() },
          ]}
        />
        <ProFormDependency name={['type']}>
          {({ type }) => ['image', 'video'].includes(type) && (
            <ProFormSelect
              name="reviewMode"
              label="生成结果审核"
              options={[
                { value: 'post', label: '先发后审' },
                { value: 'pre', label: '先审后发' },
              ]}
              rules={[{ required: true }]}
              extra="先审后发会暂缓交付，客户端需支持查询审核结果。生成成功时正常结算。"
            />
          )}
        </ProFormDependency>
        <ProFormText name="coverUrl" label="封面图 URL" placeholder="可选" />
        <ProFormTextArea name="description" label="简介" placeholder="可选" />
        <Row gutter={12}>
          <Col xs={12} sm={8}>
            <ProFormSelect
              name="priceType"
              label="计费方式"
              options={[
                { value: 'per_run', label: '按次' },
                { value: 'per_second', label: '按秒' },
                { value: 'per_image', label: '按张' },
              ]}
            />
          </Col>
          <Col xs={12} sm={8}>
            <ProFormDigit name="price" label="单价（¥）" min={0} fieldProps={{ precision: 4 }} />
          </Col>
          <Col xs={24} sm={8}>
            <ProFormSwitch name="status" label="上架" />
          </Col>
        </Row>
        <ProFormDependency name={['type', 'priceType']}>
          {({ type, priceType }) => type === 'video' && priceType === 'per_second' ? (
            <Row gutter={12}>
              <Col xs={24} sm={8}><ProFormSwitch name="billReferenceVideo" label="参考视频计费" /></Col>
              <Col xs={24} sm={16}>
                <ProFormDependency name={['billReferenceVideo']}>
                  {({ billReferenceVideo }) => billReferenceVideo ? (
                    <ProFormDigit name="referenceVideoPrice" label="带参考视频单价（¥/秒）" placeholder="留空沿用普通单价" min={0} max={999999.9999} fieldProps={{ precision: 4 }} extra="按此单价计算生成时长与全部参考视频时长之和。" />
                  ) : null}
                </ProFormDependency>
              </Col>
            </Row>
          ) : null}
        </ProFormDependency>
        <Row gutter={12}>
          <Col xs={8} sm={6}>
            <ProFormSwitch name="isHot" label="热门位" />
          </Col>
          <Col xs={8} sm={8}>
            <ProFormDigit name="hotSort" label="热门排序" min={0} />
          </Col>
          <Col xs={8} sm={10}>
            <ProFormText name="hotBadge" label="热门角标" placeholder="如 本周爆款" />
          </Col>
        </Row>
        <ProFormText name="durations" label="时长档位（秒）" placeholder="如 4,6,8,10" />
        <ProFormText name="resolutions" label="分辨率" placeholder="如 480p,720p,1080p" />
        <ProFormText name="ratios" label="画面比例" placeholder="如 16:9,9:16,3:4" />
        <ProFormList
          name="channels"
          label="渠道绑定"
          creatorButtonProps={{ creatorButtonText: '添加渠道' }}
          copyIconProps={false}
          deleteIconProps={{ tooltipText: '移除' }}
        >
          <ProFormSelect
            name="channelId"
            label="渠道"
            options={channelOptions}
            rules={[{ required: true }]}
          />
          <ProFormDigit name="priority" label="优先级（1 为主渠道）" min={1} />
          <ProFormSelect name="protocolScript" label="协议" options={PROTOCOLS} />
          <Row gutter={12}>
            <Col xs={24} sm={12}><ProFormDigit name="unitCost" label="渠道成本（¥/计费单位）" placeholder="留空表示未知" min={0} max={999999.9999} fieldProps={{ precision: 4 }} /></Col>
            <Col xs={24} sm={12}><ProFormDigit name="referenceCost" label="参考视频成本（¥/秒）" placeholder="按秒视频，留空沿用普通成本" min={0} max={999999.9999} fieldProps={{ precision: 4 }} /></Col>
          </Row>
          <ProFormSwitch name="enabled" label="启用" />
        </ProFormList>
      </ModalForm>
    </PageContainer>
  );
}
