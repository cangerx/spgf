/**
 * 视频工坊管理后台路由
 * 只保留平台业务模块；Ant Design Pro 演示页（Dashboard/表单/列表/异常等）已移除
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
    redirect: '/channel',
  },
  {
    path: '/channel',
    name: '渠道管理',
    icon: 'api',
    component: './channel',
  },
  {
    path: '/model',
    name: '模型管理',
    icon: 'robot',
    component: './model',
  },
  {
    path: '*',
    layout: false,
    component: './exception/404',
  },
];
