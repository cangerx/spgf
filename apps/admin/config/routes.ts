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
    redirect: '/model-center/model',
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
    ],
  },
  {
    path: '/model-center',
    name: '模型中心',
    icon: 'appstore',
    routes: [
      {
        path: '/model-center/model',
        name: '模型管理',
        icon: 'robot',
        component: './model',
      },
      {
        path: '/model-center/channel',
        name: '渠道管理',
        icon: 'api',
        component: './channel',
      },
    ],
  },
  {
    path: '/system',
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
        path: '/system/storage',
        name: '对象存储',
        icon: 'cloud',
        component: './storage',
      },
    ],
  },
  {
    path: '*',
    layout: false,
    component: './exception/404',
  },
];
