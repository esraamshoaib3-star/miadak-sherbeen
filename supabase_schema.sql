-- ============================================================
--  ميعادك شربين — سكيما قاعدة البيانات وسياسات الأمان
--  متوافقة حرفياً مع الكود اللي في index.html
--  شغّلي الملف كله مرة واحدة من: Supabase > SQL Editor > New query
--  الملف آمن لو اتشغل تاني (بيستخدم if not exists / or replace)
-- ============================================================

-- ملاحظة: gen_random_uuid موجود جوه Postgres من نسخة 13، مش محتاج أي إضافة

-- ------------------------------------------------------------
-- 1) جدول الأماكن (businesses)
--    الكود بيقرأ منه: id, owner_id, name, category, category_label,
--    area, tagline, rating, phone, hours, slots, blocked_today,
--    services, created_at
-- ------------------------------------------------------------
create table if not exists public.businesses (
  id             uuid primary key default gen_random_uuid(),
  owner_id       uuid references auth.users (id) on delete cascade,
  name           text not null,
  category       text not null default 'other'
                 check (category in ('medical', 'salon', 'other')),
  category_label text,
  area           text,
  tagline        text,
  rating         numeric(2, 1) default 5.0 check (rating >= 0 and rating <= 5),
  phone          text,
  hours          text,
  slots          text[] not null default '{}'::text[],
  blocked_today  text[] not null default '{}'::text[],
  services       jsonb  not null default '[]'::jsonb,
  created_at     timestamptz not null default now()
);

create index if not exists businesses_owner_idx on public.businesses (owner_id);
create index if not exists businesses_created_idx on public.businesses (created_at desc);

-- ------------------------------------------------------------
-- 2) جدول الحجوزات (bookings)
--    الكود بيكتب فيه: booking_code, business_id, service_name, price,
--    date_key, date_label, slot, customer_name, customer_phone, note, status
-- ------------------------------------------------------------
create table if not exists public.bookings (
  id              uuid primary key default gen_random_uuid(),
  booking_code    text not null unique,
  business_id     uuid not null references public.businesses (id) on delete cascade,
  service_name    text,
  price           numeric(10, 2) not null default 0,
  date_key        text not null,          -- YYYY-MM-DD
  date_label      text,                   -- اليوم / بكرة / بعد بكرة
  slot            text not null,          -- 02:00 م
  customer_name   text not null,
  customer_phone  text not null,
  note            text,
  status          text not null default 'pending'
                  check (status in ('pending', 'confirmed', 'completed', 'cancelled')),
  created_at      timestamptz not null default now()
);

create index if not exists bookings_business_date_idx
  on public.bookings (business_id, date_key);
create index if not exists bookings_created_idx on public.bookings (created_at desc);

-- أهم قيد في الجدول: مستحيل يتحجز نفس الوقت مرتين لنفس المكان في نفس اليوم.
-- ده اللي التطبيق بيعتمد عليه لما بيقول "الموعد ده اتحجز للتو".
create unique index if not exists bookings_one_per_slot
  on public.bookings (business_id, date_key, slot)
  where status <> 'cancelled';

-- ------------------------------------------------------------
-- 3) تشغيل الأمان (RLS)
--    المفتاح anon مكشوف في المتصفح، فكل الحماية هنا.
-- ------------------------------------------------------------
alter table public.businesses enable row level security;
alter table public.bookings   enable row level security;

-- الأماكن: قراءة عامة (صفحة "احجز موعدك" لازم تشوف الأماكن من غير تسجيل دخول)
drop policy if exists "businesses_public_read" on public.businesses;
create policy "businesses_public_read"
  on public.businesses for select
  to anon, authenticated
  using (true);

-- الأماكن: صاحب المكان بس هو اللي يضيف/يعدل/يمسح مكانه
drop policy if exists "businesses_owner_insert" on public.businesses;
create policy "businesses_owner_insert"
  on public.businesses for insert
  to authenticated
  with check (owner_id = auth.uid());

drop policy if exists "businesses_owner_update" on public.businesses;
create policy "businesses_owner_update"
  on public.businesses for update
  to authenticated
  using (owner_id = auth.uid())
  with check (owner_id = auth.uid());

drop policy if exists "businesses_owner_delete" on public.businesses;
create policy "businesses_owner_delete"
  on public.businesses for delete
  to authenticated
  using (owner_id = auth.uid());

-- الحجوزات: مفيش قراءة مباشرة للعميل (بيقرأ بكوده وبموبايله من الدالة lookup_booking)
-- صاحب المكان بس بيشوف حجوزات أماكنه هو
drop policy if exists "bookings_owner_read" on public.bookings;
create policy "bookings_owner_read"
  on public.bookings for select
  to authenticated
  using (
    exists (
      select 1 from public.businesses b
      where b.id = bookings.business_id and b.owner_id = auth.uid()
    )
  );

-- صاحب المكان بس بيغيّر حالة الحجز (تأكيد / إتمام / إلغاء)
drop policy if exists "bookings_owner_update" on public.bookings;
create policy "bookings_owner_update"
  on public.bookings for update
  to authenticated
  using (
    exists (
      select 1 from public.businesses b
      where b.id = bookings.business_id and b.owner_id = auth.uid()
    )
  )
  with check (
    exists (
      select 1 from public.businesses b
      where b.id = bookings.business_id and b.owner_id = auth.uid()
    )
  );

-- العميل (من غير حساب) يقدر يعمل حجز جديد بحالة pending بس
drop policy if exists "bookings_customer_insert" on public.bookings;
create policy "bookings_customer_insert"
  on public.bookings for insert
  to anon, authenticated
  with check (
    status = 'pending'
    and booking_code like 'SHB-%'
    and char_length(btrim(customer_name)) between 2 and 80
    and char_length(regexp_replace(customer_phone, '\D', '', 'g')) >= 8
    and exists (select 1 from public.businesses b where b.id = business_id)
  );

-- مفيش سياسة delete: محدش يقدر يمسح حجز. الإلغاء بيغير الحالة بس.

-- ------------------------------------------------------------
-- 3-ب) صلاحيات الجداول (grants)
--    Supabase بيدّي الصلاحيات دي تلقائياً، وسايبينها مكتوبة صريحة
--    عشان الملف يبقى كامل لوحده. الصلاحية هنا بتسمح بالمحاولة بس،
--    واللي بيحدد مين يشوف إيه هو RLS اللي فوق.
-- ------------------------------------------------------------
grant select on public.businesses to anon, authenticated;
grant insert, update, delete on public.businesses to authenticated;

grant insert on public.bookings to anon, authenticated;
grant select, update on public.bookings to authenticated;

-- ------------------------------------------------------------
-- 4) الدوال اللي التطبيق بينادي عليها
--    (security definer = بتشتغل بصلاحية المالك، وده اللي بيسمح
--     للعميل يشوف المواعيد المحجوزة من غير ما يقرأ جدول الحجوزات)
-- ------------------------------------------------------------

-- 4-أ) المواعيد المحجوزة في يوم معين (بتتنادي من صفحة الحجز)
create or replace function public.get_booked_slots(p_business_id uuid, p_date_key text)
returns table (slot text)
language sql
security definer
set search_path = public
stable
as $$
  select bk.slot
  from public.bookings bk
  where bk.business_id = p_business_id
    and bk.date_key   = p_date_key
    and bk.status    <> 'cancelled';
$$;

revoke all on function public.get_booked_slots(uuid, text) from public;
grant execute on function public.get_booked_slots(uuid, text) to anon, authenticated;

-- 4-ب) الاستعلام عن حجز برقم الحجز + الموبايل (الاتنين لازم يطابقوا)
--      المقارنة بآخر 9 أرقام، فـ 0100... و +20100... و 20100... كلهم شغالين
create or replace function public.lookup_booking(p_code text, p_phone text)
returns table (
  booking_code   text,
  status         text,
  business_name  text,
  business_phone text,
  service_name   text,
  price          numeric,
  date_key       text,
  date_label     text,
  slot           text,
  created_at     timestamptz
)
language sql
security definer
set search_path = public
stable
as $$
  select bk.booking_code,
         bk.status,
         bz.name,
         bz.phone,
         bk.service_name,
         bk.price,
         bk.date_key,
         bk.date_label,
         bk.slot,
         bk.created_at
  from public.bookings bk
  join public.businesses bz on bz.id = bk.business_id
  where upper(btrim(bk.booking_code)) = upper(btrim(p_code))
    and right(regexp_replace(bk.customer_phone, '\D', '', 'g'), 9)
      = right(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g'), 9)
  limit 1;
$$;

revoke all on function public.lookup_booking(text, text) from public;
grant execute on function public.lookup_booking(text, text) to anon, authenticated;

-- 4-ج) العميل بيلغي حجزه بنفسه (بس لو الحجز لسه pending أو confirmed)
create or replace function public.cancel_customer_booking(p_code text, p_phone text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.bookings bk
     set status = 'cancelled'
   where upper(btrim(bk.booking_code)) = upper(btrim(p_code))
     and right(regexp_replace(bk.customer_phone, '\D', '', 'g'), 9)
       = right(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g'), 9)
     and bk.status in ('pending', 'confirmed');
end;
$$;

revoke all on function public.cancel_customer_booking(text, text) from public;
grant execute on function public.cancel_customer_booking(text, text) to anon, authenticated;

-- ------------------------------------------------------------
-- 5) تأكيد سريع إن كل حاجة اتعملت
-- ------------------------------------------------------------
select 'businesses' as table_name, count(*) as rows from public.businesses
union all
select 'bookings', count(*) from public.bookings;
