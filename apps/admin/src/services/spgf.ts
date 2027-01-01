// 平台管理接口（apps/api）调用封装
import { request } from '@umijs/max';
import { API_BASE } from './ant-design-pro/api';

const opts = (extra: any = {}) => ({
  baseURL: API_BASE,
  skipErrorHandler: true,
  ...extra,
});

// ---------- 渠道 ----------
export const listChannels = (params: any) =>
  request<any>('/api/admin/channels', opts({ method: 'GET', params }));
export const listAllChannels = () =>
  request<any>('/api/admin/channels/all', opts({ method: 'GET' }));
export const createChannel = (data: any) =>
  request<any>('/api/admin/channels', opts({ method: 'POST', data }));
export const updateChannel = (id: string, data: any) =>
  request<any>(`/api/admin/channels/${id}`, opts({ method: 'PUT', data }));
export const deleteChannel = (id: string) =>
  request<any>(`/api/admin/channels/${id}`, opts({ method: 'DELETE' }));
export const testChannel = (id: string) =>
  request<any>(`/api/admin/channels/${id}/test`, opts({ method: 'POST' }));

// ---------- 模型 ----------
export const listModels = (params: any) =>
  request<any>('/api/admin/models', opts({ method: 'GET', params }));
export const createModel = (data: any) =>
  request<any>('/api/admin/models', opts({ method: 'POST', data }));
export const updateModel = (id: string, data: any) =>
  request<any>(`/api/admin/models/${id}`, opts({ method: 'PUT', data }));
export const deleteModel = (id: string) =>
  request<any>(`/api/admin/models/${id}`, opts({ method: 'DELETE' }));
export const setModelHot = (id: string, data: any) =>
  request<any>(`/api/admin/models/${id}/hot`, opts({ method: 'PATCH', data }));

// ---------- 基础信息设置 ----------
export const getSettings = () => request<any>('/api/admin/settings', opts({ method: 'GET' }));
export const updateSettings = (data: any) =>
  request<any>('/api/admin/settings', opts({ method: 'PUT', data }));

// ---------- 用户管理 ----------
export const listUsers = (params: any) =>
  request<any>('/api/admin/users', opts({ method: 'GET', params }));
export const setUserStatus = (id: string, data: any) =>
  request<any>(`/api/admin/users/${id}/status`, opts({ method: 'POST', data }));
export const setUserTier = (id: string, data: any) =>
  request<any>(`/api/admin/users/${id}/member-tier`, opts({ method: 'POST', data }));
export const listMemberTiers = () =>
  request<any>('/api/admin/member-tiers', opts({ method: 'GET' }));
