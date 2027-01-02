import { request } from '@umijs/max';
import { API_BASE } from '@/services/ant-design-pro/api';

export type Review = {
  id: string;
  userId: string;
  taskId: string | null;
  kind: string;
  mode: string;
  modelKey: string;
  status: string;
  reason?: string;
  machine?: string;
  reviewerId?: string;
  reviewedAt?: string;
  result?: { url?: string; b64_json?: string }[];
};
export type Keyword = { id: string; word: string; enabled: boolean };
const root = `${API_BASE}/api/admin/moderation/`;
export async function reviewApi<T>(
  path: string,
  method = 'GET',
  data?: unknown,
) {
  const result = await request<{ data: T }>(root + path, {
    method,
    skipErrorHandler: true,
    ...(method === 'GET' ? { params: data } : { data }),
  });
  return result.data;
}
export const previewVideo = (id: string) =>
  request<Blob>(`${root}queue/${id}/video`, {
    responseType: 'blob',
    skipErrorHandler: true,
  });
