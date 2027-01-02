import { describe, expect, it } from 'vitest';
import access from './access';

describe('后台权限', () => {
  it.each([
    ['superadmin', true, true, true],
    ['operator', false, true, false],
    ['finance', false, false, true],
    ['support', false, false, false],
    ['admin', false, false, false],
  ] as const)('%s 角色', (role, isSuper, canOperate, canFinance) => {
    expect(access({ currentUser: { access: role } })).toEqual({ isSuper, canOperate, canFinance });
  });
  it('未登录不授予权限', () => {
    expect(access(undefined)).toEqual({ isSuper: false, canOperate: false, canFinance: false });
  });
});
