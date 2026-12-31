// Switching a feature and reading what a member is shown, through the functions the application uses.

/** $1 the feature, $2 on for everyone or off for everybody. The answer is in `r`. */
export const SWITCH_SQL = `select public.apply_feature_changes(public.admin_features() ->> 'revision',
  jsonb_build_array(jsonb_build_object('feature', $1::text, 'audience', case when $2::boolean then 'everyone' else 'nobody' end))) r`

/** $1 the feature, $2 the caller's own preview, as an administrator sets it. */
export const PREVIEW_SQL = `select public.apply_feature_changes(public.admin_features() ->> 'revision',
  jsonb_build_array(jsonb_build_object('feature', $1::text, 'preview', $2::boolean))) r`

/** $1 the feature: "on", "preview" or "off" for the caller. */
export const SHOWN_SQL = 'select public.my_features() ->> $1::text r'

/** The same switch over the data API: `rpc(name, body, token)` answers `{ status, json }`. */
export async function switchOverRest(rpc, token, feature, on) {
  const revision = (await rpc('admin_features', {}, token)).json?.revision ?? 'refused'
  return rpc('apply_feature_changes', { p_revision: revision, p_changes: [{ feature, audience: on ? 'everyone' : 'nobody' }] }, token)
}
