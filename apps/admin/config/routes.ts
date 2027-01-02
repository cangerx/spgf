/**
 * 视频工坊管理后台路由
 * 菜单按业务域分组：模型中心 / 系统设置（后续模块按组追加）
 */
export default [
  {
    path: '/user',
    layout: false,
    routes: [
      {
        path: '/user/login',
        name: 'login',
        component: './user/login',
      },
      {
        path: '/user',
        redirect: '/user/login',
      },
      {
        name: '404',
        component: './exception/404',
        path: '/user/*',
      },
    ],
  },
  {
    path: '/',
    redirect: '/overview',
  },
  {
    path: '/overview',
    name: '运营概览',
    icon: 'dashboard',
    component: './operations/Overview',
  },
  // 旧地址兼容
  {
    path: '/model',
    redirect: '/model-center/model',
    layout: false,
  },
  {
    path: '/channel',
    redirect: '/model-center/channel',
    layout: false,
  },
  {
    path: '/user-center',
    name: '用户运营',
    icon: 'team',
    routes: [
      {
        path: '/user-center/users',
        name: '用户管理',
        icon: 'user',
        component: './users',
      },
      {
        path: '/user-center/tiers',
        name: '会员等级',
        component: './operations',
        access: 'isSuper',
      },
    ],
  },
  {
    path: '/model-center',
    name: '模型中心',
    icon: 'appstore',
    routes: [
      {
        path: '/model-center/model',
        access: 'canOperate',
        name: '模型管理',
        icon: 'robot',
        component: './model',
      },
      {
        path: '/model-center/channel',
        access: 'canOperate',
        name: '渠道管理',
        icon: 'api',
        component: './channel',
      },
      {
        path: '/model-center/moderation',
        name: '内容审核',
        component: './moderation',
        access: 'canOperate',
      },
      {
        path: '/model-center/tasks',
        name: '生成任务',
        component: './operations',
      },
    ],
  },
  {
    path: '/finance',
    name: '财务管理',
    icon: 'wallet',
    access: 'canFinance',
    routes: [
      {
        path: '/finance/wallet',
        name: '用户余额',
        component: './finance',
        access: 'canFinance',
      },
      {
        path: '/finance/ledger',
        name: '账户流水',
        component: './finance',
        access: 'canFinance',
      },
      {
        path: '/finance/usage',
        name: '消费明细',
        component: './finance',
        access: 'canFinance',
      },
      {
        path: '/finance/orders',
        name: '手动充值订单',
        component: './finance',
        access: 'canFinance',
      },
      {
        path: '/finance/online',
        name: '在线订单',
        component: './finance/online',
        access: 'canFinance',
      },
      {
        path: '/finance/report',
        name: '经营与对账',
        component: './finance/report',
        access: 'canFinance',
      },
      {
        path: '/finance/reconciliation',
        name: '每日核对',
        component: './finance/reconciliation',
        access: 'canFinance',
      },
      {
        path: '/finance/plans',
        name: '充值套餐',
        component: './operations',
        access: 'canFinance',
      },
    ],
  },
  {
    path: '/system',
    access: 'canOperate',
    name: '系统设置',
    icon: 'setting',
    routes: [
      {
        path: '/system/site',
        name: '基础信息设置',
        icon: 'profile',
        component: './settings/site',
      },
      {
        path: '/system/payment',
        name: '支付设置',
        component: './settings/payment',
        access: 'isSuper',
      },
      {
        path: '/system/storage',
        name: '对象存储',
        icon: 'cloud',
        component: './storage',
      },
      {
        path: '/system/generation',
        name: '生成风控与渠道策略',
        icon: 'safety',
        component: './settings/generation',
      },
      {
        path: '/system/admins',
        name: '管理员管理',
        component: './admins',
        access: 'isSuper',
      },
      {
        path: '/system/logs',
        name: '操作日志',
        component: './operations',
        access: 'isSuper',
      },
    ],
  },
  {
    path: '*',
    layout: false,
    component: './exception/404',
  },
];
