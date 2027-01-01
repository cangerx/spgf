// @ts-ignore
/* eslint-disable */
import { request } from '@umijs/max';

// 平台 API 地址（开发环境直连 apps/api，CORS 已在服务端开启）
export const API_BASE = 'http://127.0.0.1:8000';

const TOKEN_KEY = 'spgf_admin_token';
export const getToken = () => localStorage.getItem(TOKEN_KEY);
export const clearToken = () => localStorage.removeItem(TOKEN_KEY);

/** 获取当前管理员 GET /api/admin/me */
export async function currentUser(options?: { [key: string]: any }) {
  const res = await request<{
    code: number;
    data: { id: string; username: string; displayName?: string; role: string };
  }>(`${API_BASE}/api/admin/me`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${getToken() || ''}` },
    ...(options || {}),
  });
  // 映射为 ProLayout 期望的 CurrentUser 形状
  const admin = res?.data;
  return {
    data: admin
      ? {
          userid: admin.id,
          username: admin.username,
          name: admin.displayName || admin.username,
          avatar: undefined,
          access: admin.role,
        }
      : undefined,
  };
}

/** 退出登录：清 token 即可（JWT 无状态） */
export async function outLogin(options?: { [key: string]: any }) {
  clearToken();
  return { status: 'ok', type: 'account' } as Record<string, any>;
}

/** 登录接口 POST /api/admin/login */
export async function login(body: API.LoginParams, options?: { [key: string]: any }) {
  try {
    const res = await request<{
      code: number;
      data: { token: string; admin: { id: string; username: string; displayName?: string; role: string } };
    }>(`${API_BASE}/api/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      data: { username: body.username, password: body.password },
      skipErrorHandler: true,
      ...(options || {}),
    });
    if (res?.code === 0 && res.data?.token) {
      localStorage.setItem(TOKEN_KEY, res.data.token);
      return { status: 'ok', type: 'account', currentAuthority: 'admin' } as API.LoginResult;
    }
    return { status: 'error', type: 'account', currentAuthority: 'guest' } as API.LoginResult;
  } catch (e: any) {
    // 401/400 等错误统一按登录失败处理
    return { status: 'error', type: 'account', currentAuthority: 'guest' } as API.LoginResult;
  }
}

/** 此处后端没有提供注释 GET /api/notices */
export async function getNotices(options?: { [key: string]: any }) {
  return request<API.NoticeIconList>('/api/notices', {
    method: 'GET',
    ...(options || {}),
  });
}

/** 获取规则列表 GET /api/rule */
export async function rule(
  params: {
    // query
    /** 当前的页码 */
    current?: number;
    /** 页面的容量 */
    pageSize?: number;
  },
  options?: { [key: string]: any },
) {
  return request<API.RuleList>('/api/rule', {
    method: 'GET',
    params: {
      ...params,
    },
    ...(options || {}),
  });
}

/** 更新规则 PUT /api/rule */
export async function updateRule(options?: { [key: string]: any }) {
  return request<API.RuleListItem>('/api/rule', {
    method: 'POST',
    data: {
      method: 'update',
      ...(options || {}),
    },
  });
}

/** 新建规则 POST /api/rule */
export async function addRule(options?: { [key: string]: any }) {
  return request<API.RuleListItem>('/api/rule', {
    method: 'POST',
    data: {
      method: 'post',
      ...(options || {}),
    },
  });
}

/** 删除规则 DELETE /api/rule */
export async function removeRule(options?: { [key: string]: any }) {
  return request<Record<string, any>>('/api/rule', {
    method: 'POST',
    data: {
      method: 'delete',
      ...(options || {}),
    },
  });
}
