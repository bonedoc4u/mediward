-- One row of JSON describing what a database holds, without showing any of it:
-- for every table a row count and a checksum. Read-only. Used to prove that a
-- restored copy equals the original (backup-production.sh, test-restore.sh).
select json_build_object(
  'tables', (
    select json_object_agg(t.name, json_build_object('rows', x.r[1], 'checksum', x.r[2]) order by t.name)
    from (
      select format('public.%s', tablename) as name,
             format('select count(*) as c, coalesce(md5(string_agg(h, '''' order by h)), ''empty'') as m from (select md5(t::text) as h from public.%I t) s', tablename) as q
      from pg_tables where schemaname = 'public'
      union all
      select 'auth.users',
             'select count(*) as c, coalesce(md5(string_agg(h, '''' order by h)), ''empty'') as m from (select md5(concat_ws(''|'', id, email, encrypted_password, raw_app_meta_data, raw_user_meta_data)) as h from auth.users) s'
      union all
      select 'auth.identities',
             'select count(*) as c, coalesce(md5(string_agg(h, '''' order by h)), ''empty'') as m from (select md5(concat_ws(''|'', user_id, provider, provider_id)) as h from auth.identities) s'
      union all
      select 'storage.buckets',
             'select count(*) as c, coalesce(md5(string_agg(h, '''' order by h)), ''empty'') as m from (select md5(concat_ws(''|'', id, name, public)) as h from storage.buckets) s'
      union all
      select 'storage.objects',
             'select count(*) as c, coalesce(md5(string_agg(h, '''' order by h)), ''empty'') as m from (select md5(concat_ws(''|'', bucket_id, name, metadata->>''size'')) as h from storage.objects) s'
    ) t
    cross join lateral (
      select array[
        (xpath('/row/c/text()', d))[1]::text,
        (xpath('/row/m/text()', d))[1]::text
      ] as r
      from (select query_to_xml(t.q, false, true, '') as d) y
    ) x
  ),
  'access_rules', (
    select json_build_object('rows', count(*), 'checksum', md5(string_agg(concat_ws('|', schemaname, tablename, policyname, cmd, roles::text, qual, with_check), ',' order by schemaname, tablename, policyname)))
    from pg_policies where schemaname in ('public', 'storage')
  ),
  'vault_secrets', (select count(*) from vault.secrets)
) as fingerprint;
