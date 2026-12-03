-- SIG-1647: a chapter of kind 'test' (exercises) exposes only that flag in the public outline.
-- Built on the SIG-1642 definition (line `hasVideo`); the PGN stays gated.
create or replace function private.course_outline(chapters jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', chapter -> 'id',
        'title', chapter -> 'title',
        'hasVideo', coalesce(nullif(chapter ->> 'videoUrl', '') is not null, false),
        'variations', coalesce(
          (
            select jsonb_agg(
              jsonb_build_object('id', variation -> 'id', 'title', variation -> 'title')
              || jsonb_strip_nulls(jsonb_build_object(
                'kind', case when variation ->> 'kind' in ('trainable', 'informational') then variation -> 'kind' end,
                'priority', case when jsonb_typeof(variation -> 'priority') = 'boolean' then variation -> 'priority' end,
                'quickstart', case when jsonb_typeof(variation -> 'quickstart') = 'boolean' then variation -> 'quickstart' end,
                'hasVideo', case when nullif(variation ->> 'videoUrl', '') is not null then 'true'::jsonb end
              ))
              order by ord
            )
            from jsonb_array_elements(coalesce(chapter -> 'variations', '[]'::jsonb)) with ordinality as v(variation, ord)
          ),
          '[]'::jsonb
        )
      )
      || jsonb_strip_nulls(jsonb_build_object(
        'kind', case when chapter ->> 'kind' = 'test' then chapter -> 'kind' end
      ))
      order by ord
    ),
    '[]'::jsonb
  )
  from jsonb_array_elements(coalesce(chapters, '[]'::jsonb)) with ordinality as c(chapter, ord);
$$;

revoke all on function private.course_outline(jsonb) from public, anon, authenticated;

-- Backfill. The courses_sync_content trigger fires only on updates of
-- `chapters`, and courses_sync_published_at only on status/published_at,
-- so rewriting `outline` triggers neither.
update public.courses
set outline = private.course_outline(chapters)
where outline is distinct from private.course_outline(chapters);
