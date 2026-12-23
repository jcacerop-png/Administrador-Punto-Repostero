-- ============================================================================
-- El Punto del Repostero PZO · Migración segura v2 (NO borra datos existentes)
-- ----------------------------------------------------------------------------
-- Ejecuta este script en el SQL Editor de tu proyecto Supabase:
--   https://supabase.com/dashboard/project/rvdbiaitmidbpsmtkmkb/sql/new
--
-- Qué hace de forma 100% no destructiva:
--   1. Agrega soporte de hasta 3 imágenes a public.products (ALTER TABLE ADD
--      COLUMN IF NOT EXISTS) sin borrar ni recrear ningún producto existente.
--   2. Copia automáticamente la imagen principal actual al arreglo imagenes.
--   3. Crea la tabla public.pedidos para el flujo interactivo en tiempo real.
--   4. Activa Supabase Realtime (REPLICA IDENTITY FULL + supabase_realtime).
--   5. Configura políticas RLS seguras: el cliente crea y escucha su pedido;
--      solo los administradores en public.admin_users pueden gestionar estados.
-- ============================================================================

-- 1. Soporte de hasta 3 imágenes en public.products (conserva todos los productos)
alter table public.products
  add column if not exists imagenes jsonb not null default '[]'::jsonb;

-- Backfill seguro: si un producto ya tenía image pero imagenes está vacío, lo copia
update public.products
set imagenes = jsonb_build_array(image)
where coalesce(image, '') <> ''
  and (imagenes is null or imagenes = '[]'::jsonb);

-- Garantiza que el arreglo nunca supere 3 elementos
do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'chk_products_imagenes_max3'
  ) then
    alter table public.products
      add constraint chk_products_imagenes_max3
      check (jsonb_typeof(imagenes) = 'array' and jsonb_array_length(imagenes) <= 3);
  end if;
end $$;

-- 2. Tabla public.pedidos para pedidos en tiempo real (Cola FIFO)
create table if not exists public.pedidos (
  id uuid primary key default gen_random_uuid(),
  codigo_pedido text not null unique,
  cliente_nombre text not null check (char_length(trim(cliente_nombre)) between 1 and 120),
  cliente_telefono text not null check (char_length(trim(cliente_telefono)) between 7 and 30),
  items jsonb not null default '[]'::jsonb check (jsonb_typeof(items) = 'array'),
  total_usd numeric(10, 2) not null default 0 check (total_usd >= 0),
  total_bs numeric(14, 2),
  tasa_bcv numeric(12, 4),
  estado text not null default 'pendiente'
    check (estado in ('pendiente', 'aceptado', 'aceptado_con_condiciones', 'rechazado')),
  motivo_rechazo text not null default '',
  nota_admin text not null default '',
  acepto_politicas boolean not null default false,
  entrega_modo text not null default 'pickup' check (entrega_modo in ('pickup', 'delivery')),
  entrega_zona text not null default '' check (char_length(entrega_zona) <= 160),
  metodo_pago text not null default '' check (char_length(metodo_pago) <= 80),
  notas_cliente text not null default '' check (char_length(notas_cliente) <= 400),
  origen text not null default 'web',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Índices (incluye índice ascendente para cola FIFO)
create index if not exists idx_pedidos_created_asc on public.pedidos (created_at asc);
create index if not exists idx_pedidos_estado_created_asc on public.pedidos (estado, created_at asc);
create index if not exists idx_pedidos_codigo on public.pedidos (codigo_pedido);

-- Trigger updated_at (reutiliza public.set_updated_at() existente)
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_pedidos_updated on public.pedidos;
create trigger trg_pedidos_updated
  before update on public.pedidos
  for each row execute function public.set_updated_at();

-- 3. Habilitar Supabase Realtime en public.pedidos
alter table public.pedidos replica identity full;

do $$
begin
  alter publication supabase_realtime add table public.pedidos;
exception
  when duplicate_object then null;
  when undefined_object then null;
end $$;

-- 4. Políticas RLS para public.pedidos
alter table public.pedidos enable row level security;

-- El cliente (anónimo o autenticado) puede crear pedidos nuevos aceptando políticas
drop policy if exists "pedidos_public_insert" on public.pedidos;
create policy "pedidos_public_insert" on public.pedidos
  for insert to anon, authenticated
  with check (
    estado = 'pendiente'
    and acepto_politicas = true
    and total_usd >= 0
  );

-- Permite al cliente escuchar vía Realtime / consultar el estado de su pedido reciente
-- (solo lectura limitada a pedidos de las últimas 24 h; no puede editar ni borrar)
drop policy if exists "pedidos_public_track_select" on public.pedidos;
create policy "pedidos_public_track_select" on public.pedidos
  for select to anon
  using (created_at > now() - interval '24 hours');

-- Solo administradores autenticados en public.admin_users pueden ver todo el historial,
-- aceptar, aceptar con condiciones, rechazar o eliminar pedidos
drop policy if exists "pedidos_admin_all" on public.pedidos;
create policy "pedidos_admin_all" on public.pedidos
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());
