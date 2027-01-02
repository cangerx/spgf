/**
 * @see https://umijs.org/docs/max/access#access
 * */
export default function access(
  initialState: { currentUser?: API.CurrentUser } | undefined,
) {
  const { currentUser } = initialState ?? {};
  return {
    isSuper: currentUser?.access === 'superadmin',
    canFinance: ['superadmin', 'finance'].includes(currentUser?.access ?? ''),
    canOperate: ['superadmin', 'operator'].includes(currentUser?.access ?? ''),
  };
}
