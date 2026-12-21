-- ============================================================================
-- El Punto Repostero · Activación de Imágenes en Vivo + Notificaciones Realtime
-- ----------------------------------------------------------------------------
-- Ejecutar UNA SOLA VEZ en Supabase → SQL Editor → New query → Run.
-- ============================================================================

-- 1. Bucket público "catalogo" para guardar fotos de productos, marcas y carrusel
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'catalogo',
  'catalogo',
  true,
  5242880,
  array['image/jpeg', 'image/png', 'image/webp', 'image/gif']
)
on conflict (id) do update set
  public = true,
  file_size_limit = 5242880,
  allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp', 'image/gif'];

-- 2. Políticas estrictas de Storage (lectura pública; SOLO administradores suben o borran)
drop policy if exists "catalogo_public_read" on storage.objects;
create policy "catalogo_public_read"
  on storage.objects for select
  using (bucket_id = 'catalogo');

drop policy if exists "catalogo_admin_insert" on storage.objects;
create policy "catalogo_admin_insert"
  on storage.objects for insert to authenticated
  with check (bucket_id = 'catalogo' and public.is_admin());

drop policy if exists "catalogo_admin_update" on storage.objects;
create policy "catalogo_admin_update"
  on storage.objects for update to authenticated
  using (bucket_id = 'catalogo' and public.is_admin())
  with check (bucket_id = 'catalogo' and public.is_admin());

drop policy if exists "catalogo_admin_delete" on storage.objects;
create policy "catalogo_admin_delete"
  on storage.objects for delete to authenticated
  using (bucket_id = 'catalogo' and public.is_admin());

-- 3. Activar Realtime para recibir alertas instantáneas de nuevos pedidos
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'orders'
  ) then
    alter publication supabase_realtime add table public.orders;
  end if;
end $$;

-- 4. Verificación rápida de seguridad en tablas existentes
alter table public.admin_users enable row level security;
alter table public.orders enable row level security;
alter table public.order_items enable row level security;
